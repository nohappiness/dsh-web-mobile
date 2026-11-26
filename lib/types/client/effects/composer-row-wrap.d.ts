import type { ClientContext } from '@deepseek-ai/dsh-client-runtime/client';
/** Marker value read by layout.css.ts. */
export declare const ROW_WRAP_MARKER = "composer-row-wrap";
/**
 * Arm the marker on mobile. The task is owned by this effect instance (per apply),
 * so a same-environment reload rebuilds it from scratch; the marker is removed on
 * dispose and on every breakpoint change.
 * @param ctx - Client context, used only to own the effect.
 */
export declare function installComposerRowWrap(ctx: ClientContext): void;
//# sourceMappingURL=composer-row-wrap.d.ts.map