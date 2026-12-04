/** The messages between the extension and the vectorizer panel.
 *
 * The image travels as a `data:` URI, not as a webview resource URI: the
 * canvas must read the pixels back with `getImageData`, and an image served
 * from another origin taints the canvas, so the read throws a security error.
 * A `data:` URI is the document's own origin. */

import type { VectorizeOptions } from "../core/vectorize/vectorize"

/** Extension → panel. */
export type ToPanel =
	| { type: "image"; name: string; data: string; options: VectorizeOptions }
	| { type: "saved"; path: string }
	| { type: "error"; message: string }

/** Panel → extension. */
export type FromPanel =
	| { type: "ready" }
	| { type: "save"; svg: string }
	| { type: "copy"; svg: string }
	/** A tracing finished; the extension keeps it as `lastResult`. */
	| { type: "traced"; layers: number; shapes: number; width: number; height: number }
	| { type: "error"; message: string }
