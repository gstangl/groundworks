# Local technical errors

These integrations are explicit local developer surfaces. They render failed document navigations in a neutral, offline terminal and compiler errors in one modal. They do not install production handlers or change machine-readable CLI/supervisor diagnostics.

## Vite development and preview

In the project's Vite configuration:

```js
import { groundworksViteErrors } from '@gstangl/groundworks/lib/technical-errors.mjs';
export default { plugins: [groundworksViteErrors()] };
```

Qualified host: Vite8.3.5. The plugin runs only for `serve`, including `vite preview`. The independent development client listens to Vite's compiler channel, including errors before the application entry imports. Repeated errors update one terminal. Close/Escape restore focus, preserve unsaved input, and valid hot updates dismiss the modal. Normal reload behavior remains the host’s. Astro7.4.2 normally reloads on the next source write after a compiler error; the overlay does not suppress that reload or promise input survives it. Explicit `server.hmr: false` or `server.hmr.overlay: false` excludes the custom compiler client. Preview and production artifacts contain no compiler client.

## Astro development and static preview

```js
import { groundworksAstroErrors } from '@gstangl/groundworks/lib/technical-errors.mjs';
export default { integrations: [groundworksAstroErrors()] };
```

Qualified host: Astro7.4.2. Its development integration supplies the explicit Astro source label. The integration does not alter `astro build` or automatically intercept `astro preview`.

After building, use the explicit static-preview entry script:

```js
import { startAstroPreview } from '@gstangl/groundworks/lib/technical-errors.mjs';
const preview = await startAstroPreview({
  root: process.cwd(),
  server: { host: '127.0.0.1', port: Number(process.env.PORT ?? 4321), open: false }
});
// On shutdown: await preview.stop().
```

This wraps only the new owned server returned by the tested Astro static-preview implementation. Unsupported adapter previews without that Node HTTP server fail explicitly and stop their newly created instance. SSR adapter previews are not qualified. A plain `astro preview` invocation is not the wrapper. Run the entry script through the task's existing Portless preview command.

## Response boundary

Only failed GET document/iframe navigations are eligible. Already-ended plain-text, bare diagnostic fragments and empty failures may be rendered; HTTP status remains unchanged. APIs/JSON, assets, attachments, background fetches, encoded responses, authored complete HTML pages and already-streaming output pass through. An explicit `X-Groundworks-Error: preserve` header opts a response out. Streaming is never buffered. Diagnostics are text, not instructions or HTML.

The terminal bundles unmodified JetBrains Mono Regular with its SIL Open Font License. Copy reads only the current diagnostic. Success is announced to assistive technology; denied permission selects the text and explains manual copying. No remote font service or application bundle is needed.

`attachTechnicalErrors(httpServer, {source})` is available for an explicitly owned local Node server; it never locates or patches another process. Provide a source name deliberately. Do not expose stacktraces on a production product route.

## Limits

Native Portless0.15.7 missing-route and loop pages belong to its private proxy renderer; it offers no supported template hook. No installed dependency, shared proxy, trust setting or global route is patched. Browser-owned DNS, TLS and connection-refusal screens cannot be replaced without a responding owned server. Compiler transport is the host's existing Vite channel; arbitrary browser/runtime exceptions outside that channel remain the adopter's responsibility.

Framework qualification and an adopting project's installation, actual preview configuration and human acceptance are separate. Preserve project-owned configuration during upgrades.
