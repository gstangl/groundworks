"""Serialize check ownership with a POSIX advisory lock."""

import fcntl
import json
import os
import pathlib
import shutil
import subprocess
import sys
import time


def alive(pid):
    if not isinstance(pid, int) or pid <= 0:
        return False
    try:
        os.kill(pid, 0)
        return True
    except PermissionError:
        return True
    except ProcessLookupError:
        return False


def group_alive(group):
    if not isinstance(group, int) or group <= 0:
        return False
    try:
        os.killpg(group, 0)
        return True
    except PermissionError:
        return True
    except ProcessLookupError:
        return False


def surviving_work(holder):
    """Exclude the owner and inspection ancestors, retain surviving children."""
    probe = subprocess.Popen(['ps', '-axo', 'pid=,ppid=,pgid=,stat='], stdout=subprocess.PIPE, text=True)
    output, _ = probe.communicate()
    if probe.returncode:
        return holder.get('survivors') or [{'pid': holder.get('pid'), 'group': holder.get('process_group')}]
    processes = {}
    for line in output.splitlines():
        parts = line.split()
        if len(parts) == 4:
            processes[int(parts[0])] = (int(parts[1]), int(parts[2]), parts[3])
    excluded = {probe.pid}
    for start in [holder.get('pid'), os.getpid()]:
        current = start
        while current and current not in excluded:
            excluded.add(current)
            current = processes.get(current, (0, 0, ''))[0]
    roots = {holder.get('pid')} | {item.get('pid') for item in holder.get('survivors', [])}
    groups = {item.get('group') for item in holder.get('survivors', []) if item.get('group')}
    work = []
    for pid, (parent, group, state) in processes.items():
        if pid in excluded or state.startswith('Z'):
            continue
        if pid in roots or group in groups or (group == holder.get('process_group') and (not alive(holder.get('pid')) or parent <= 1)):
            work.append({'pid': pid, 'group': group})
            continue
        seen = set()
        while parent and parent not in seen:
            if parent in roots:
                work.append({'pid': pid, 'group': group})
                break
            seen.add(parent)
            parent = processes.get(parent, (0, 0, ''))[0]
    return work


def read_holder(directory):
    try:
        return json.loads((directory / 'holder.json').read_text())
    except (FileNotFoundError, NotADirectoryError, ValueError):
        return None


MARKER = 'shared-marker'


def occupied(directory):
    """The live holder of a lock directory, or None when it is free or stale.

    The marker of shared checks in the exclusive directory is no holder here.
    """
    current = read_holder(directory)
    if not current or current.get('kind') == MARKER:
        return None
    if current.get('release_requested'):
        work = surviving_work(current)
        if work:
            current['survivors'] = work
            (directory / 'holder.json').write_text(json.dumps(current))
            return current
        return None
    if alive(current.get('pid')) or group_alive(current.get('process_group')):
        return current
    return None


def expired(request):
    deadline = request.get('deadlineMs')
    return deadline is not None and time.time_ns() >= deadline * 1_000_000


def matches_checkout(request):
    """Revalidate only an eligible revision-bound job, after contention."""
    plan = request.get('expected')
    if not plan:
        return True
    try:
        status = subprocess.run(
            ['git', '--no-optional-locks', 'status', '--porcelain=v2', '--branch',
             '--no-ahead-behind', '--untracked-files=normal', '-z'],
            cwd=request['holder']['cwd'], stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL, timeout=2,
        )
    except (OSError, subprocess.TimeoutExpired):
        return False
    rows = status.stdout.split(b'\0')
    branch = plan['branch'] or '(detached)'
    return (not status.returncode and b'# branch.oid ' + plan['revision'].encode() in rows
            and b'# branch.head ' + branch.encode() in rows
            and all(not row or row.startswith(b'# ') for row in rows))


def claim(directory, request):
    if expired(request):
        return 'expired'
    if not matches_checkout(request):
        return 'changed'
    if expired(request):
        return 'expired'
    if directory.exists():
        shutil.rmtree(directory)
    directory.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    directory.mkdir(mode=0o700)
    holder = request['holder']
    try:
        holder['process_group'] = os.getpgid(request['pid'])
    except ProcessLookupError:
        holder['process_group'] = None
    (directory / 'holder.json').write_text(json.dumps(holder))
    return True


def release(directory, pid):
    current = read_holder(directory)
    if not current or current.get('pid') != pid or current.get('kind') == MARKER:
        return False
    work = surviving_work(current)
    if work:
        current['release_requested'] = True
        current['survivors'] = work
        (directory / 'holder.json').write_text(json.dumps(current))
    else:
        shutil.rmtree(directory)
    return True


def write_queue(path, waiting):
    if not waiting:
        path.unlink(missing_ok=True)
        return
    pending = path.with_suffix('.waiting.next')
    pending.write_text(json.dumps(waiting))
    pending.replace(path)


def read_queue(path):
    try:
        stored = json.loads(path.read_text())
    except (FileNotFoundError, ValueError):
        return []
    entries = [stored] if isinstance(stored, dict) else stored if isinstance(stored, list) else []
    live = [entry for entry in entries if isinstance(entry, dict)
            and not expired(entry) and alive(entry.get('pid'))]
    if live != entries:
        write_queue(path, live)
    return live


def sync_marker(exclusive, slots, waiting_file):
    """Keep legacy exclusives out while shared work runs or the queue has a turn."""
    current = read_holder(exclusive)
    if current and current.get('kind') != MARKER and occupied(exclusive):
        return
    live = [h for d in (sorted(slots.iterdir(), key=lambda d: d.name) if slots.is_dir() else []) for h in [occupied(d)] if h]
    owners = [*live, *read_queue(waiting_file)]
    if not owners:
        if exclusive.exists() and (not current or current.get('kind') == MARKER):
            shutil.rmtree(exclusive)
        return
    first = owners[0]
    label = f"shared checks ({len(live)})" if live else 'exclusive checks queued'
    # The old reader checks every surviving process in this format.
    survivors = [member for holder in owners for member in (
        [{'pid': holder.get('pid'), 'group': holder.get('process_group')}] +
        holder.get('survivors', [])
    )]
    # A marker owns no process. The legacy scan excludes its pid from survivors.
    marker = {'pid': 0, 'kind': MARKER,
              'label': label, 'cwd': first.get('cwd'), 'startedAt': first.get('startedAt'),
              'release_requested': True, 'survivors': survivors}
    if current == marker:
        return
    exclusive.mkdir(mode=0o700, exist_ok=True)
    pending = exclusive / 'holder.next.json'
    pending.write_text(json.dumps(marker))
    pending.replace(exclusive / 'holder.json')


def change_owner(request):
    """One exclusive holder, or up to `capacity` shared slots.

    An exclusive run excludes every slot. A queued exclusive run stops new
    shared runs, so the slots drain and it is not starved.
    """
    exclusive = pathlib.Path(request['lockDir'])
    slots = pathlib.Path(str(exclusive) + '.slots')
    waiting_file = pathlib.Path(str(exclusive) + '.waiting')
    exclusive.parent.mkdir(parents=True, exist_ok=True)
    # Keep this file: removing it would let processes lock different inodes.
    descriptor = os.open(str(exclusive) + '.guard', os.O_CREAT | os.O_RDWR, 0o600)
    with os.fdopen(descriptor, 'a') as guard:
        if request.get('immediate'):
            try:
                fcntl.flock(guard, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                return 'contended'
        else:
            fcntl.flock(guard, fcntl.LOCK_EX)
        if expired(request):
            return 'expired'
        result = decide(request, exclusive, slots, waiting_file)
        if request['operation'] in ('acquire', 'release', 'withdraw'):
            sync_marker(exclusive, slots, waiting_file)
        return result


def checkout_of(holder):
    path = holder.get('checkout') or holder.get('cwd')
    return os.path.realpath(path) if path else None


def decide(request, exclusive, slots, waiting_file):
    pid = request['pid']
    slot_dirs = sorted(slots.iterdir(), key=lambda d: d.name) if slots.is_dir() else []
    waiting = read_queue(waiting_file)
    if request['operation'] in ('release', 'withdraw'):
        remaining = [entry for entry in waiting if entry.get('pid') != pid]
        if remaining != waiting:
            write_queue(waiting_file, remaining)
    if request['operation'] == 'release':
        for directory in [exclusive, *slot_dirs]:
            if release(directory, pid):
                break
        return True
    if request['operation'] == 'withdraw':
        return True
    if request['operation'] == 'holders':
        live = [h for h in [occupied(exclusive)] if h]
        live += [dict(h, slot=d.name) for d in slot_dirs for h in [occupied(d)] if h]
        return {'holders': live, 'waiting': waiting[0] if waiting else None}
    held = occupied(exclusive)
    live_slots = {d: holder for d in slot_dirs for holder in [occupied(d)] if holder}
    if not request.get('shared'):
        # The first queued exclusive run goes first; a later one waits behind it.
        if held or live_slots or (waiting and waiting[0].get('pid') != pid):
            if request.get('queue') and all(entry.get('pid') != pid for entry in waiting):
                # A bounded waiter can time out while the guard is held.
                # Store its limit so even a live process loses that turn.
                entry = dict(request['holder'])
                if 'deadlineMs' in request:
                    entry['deadlineMs'] = request['deadlineMs']
                write_queue(waiting_file, [*waiting, entry])
            return False
        result = claim(exclusive, request)
        if result is True and waiting:
            write_queue(waiting_file, waiting[1:])
        return result
    if held or waiting:
        return False
    if len(live_slots) >= max(1, int(request.get('capacity') or 1)):
        return False
    wanted_checkout = checkout_of(request['holder'])
    resources = set(request['holder'].get('resources', []))
    for holder in live_slots.values():
        if checkout_of(holder) == wanted_checkout or not resources.isdisjoint(holder.get('resources', [])):
            return False
    taken = {d.name for d in live_slots}
    index = next(i for i in range(len(taken) + 1) if str(i) not in taken)
    return claim(slots / str(index), request)


if __name__ == '__main__':
    request = json.load(sys.stdin)
    if request.get('operation') == 'descendants':
        pid = request.get('pid')
        print(json.dumps(surviving_work({'pid': pid, 'process_group': pid, 'survivors': request.get('survivors', [])}) if isinstance(pid, int) and pid > 0 else []))
    else:
        print(json.dumps(change_owner(request)))
