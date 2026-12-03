import * as assert from "node:assert/strict"
import { describe, it } from "node:test"
import { looksLikeTemplate, templateTokens } from "./templates"

describe("V templates", () => {
	it("tells a template from plain HTML", () => {
		assert.ok(looksLikeTemplate("<ul>\n@for item in items\n<li>@{item}</li>\n@end\n</ul>"))
		assert.ok(looksLikeTemplate("<p>@{user.name}</p>"))
		assert.ok(!looksLikeTemplate("<p>mail me at a@b.com</p>"))
	})

	it("colors directives, paths, conditions and values", () => {
		const text = [
			"@include 'header.html'",
			"@if user.admin {",
			"<p>Hi @{user.name}, @@home</p>",
			"}",
			"@for i, item in items",
			"@end",
		].join("\n")
		const shown = templateTokens(text).map((token) => {
			const line = text.split("\n")[token.line] as string
			return `${token.kind}:${line.slice(token.start, token.start + token.length)}`
		})
		assert.deepEqual(shown, [
			"keyword:@include",
			"string:'header.html'",
			"keyword:@if",
			"expression:user.admin",
			"variable:@{user.name}",
			"keyword:@for",
			"expression:i, item in items",
			"keyword:@end",
		])
	})
})
