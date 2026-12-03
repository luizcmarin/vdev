/** V's HTML templates (`$tmpl` and veb's `$veb.html()`), as
 * `vlib/v/TEMPLATES.md` describes them: what to color. No `vscode` here.
 *
 *     @if user.admin          block directives, closed by @end, @endif, @endfor
 *     @for item in items {    ...or by `}` in HTML templates
 *     @include 'header.html'  @js 'app.js'  @css 'app.css'
 *     <p>@{user.name}</p>     a value; `@@` is a plain `@`
 */

export type TemplateTokenKind = "keyword" | "variable" | "string" | "expression"

export interface TemplateToken {
	line: number
	start: number
	length: number
	kind: TemplateTokenKind
}

const directive = /^(\s*)(@(?:if|for|else|end|endif|endfor|include|js|css))\b(.*)$/

/** True when an HTML text uses template directives: only those files get
 * template colors. */
export function looksLikeTemplate(text: string): boolean {
	return /^\s*@(?:if|for|end|endif|endfor|include|js|css)\b|@\{[^}\n]+\}/m.test(text)
}

/** The template tokens of `text`, line by line, in order. */
export function templateTokens(text: string): TemplateToken[] {
	const tokens: TemplateToken[] = []
	for (const [line, raw] of text.split("\n").entries()) {
		const source = raw.replace(/\r$/, "")
		const block = directive.exec(source)
		let from = 0
		if (block) {
			const start = (block[1] as string).length
			const word = block[2] as string
			tokens.push({ line, start, length: word.length, kind: "keyword" })
			const rest = block[3] as string
			const restStart = start + word.length
			if (/^@(?:include|js|css)$/.test(word)) {
				const path = /^\s*('[^']*'|"[^"]*")/.exec(rest)
				if (path) {
					const offset = restStart + rest.indexOf(path[1] as string)
					tokens.push({
						line,
						start: offset,
						length: (path[1] as string).length,
						kind: "string",
					})
				}
			} else if (/^@(?:if|for)$/.test(word)) {
				// The condition, up to a `{` that opens an HTML block.
				const condition = rest.replace(/\{.*$/, "").trimEnd()
				const lead = condition.length - condition.trimStart().length
				if (condition.trim()) {
					tokens.push({
						line,
						start: restStart + lead,
						length: condition.length - lead,
						kind: "expression",
					})
				}
			}
			from = restStart + rest.length
			if (/^@(?:include|js|css|if|for)$/.test(word)) continue
		}
		for (const match of source.slice(from).matchAll(/@@|@\{[^}]*\}/g)) {
			if (match[0] === "@@") continue
			tokens.push({
				line,
				start: from + match.index,
				length: match[0].length,
				kind: "variable",
			})
		}
	}
	return tokens
}
