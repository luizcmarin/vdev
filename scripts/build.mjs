// Bundles the extension, its unit tests or its integration tests with esbuild.
//
//   node scripts/build.mjs               the extension, with source maps
//   node scripts/build.mjs --prod        the extension, minified
//   node scripts/build.mjs --watch       the extension, rebuilt on change
//   node scripts/build.mjs --tests       every src/**/*.test.ts (they never import `vscode`)
//   node scripts/build.mjs --integration every src/test/*.integration.ts
//
// The file lists are built here rather than in package.json because npm runs
// scripts through cmd.exe on Windows, which does not expand globs.
import * as esbuild from "esbuild"
import { readdirSync } from "node:fs"
import { join } from "node:path"

const args = new Set(process.argv.slice(2))

function find(dir, suffix) {
	return readdirSync(dir, { withFileTypes: true, recursive: true })
		.filter((entry) => entry.isFile() && entry.name.endsWith(suffix))
		.map((entry) => join(entry.parentPath, entry.name))
}

const common = {
	bundle: true,
	platform: "node",
	target: "node22",
	format: "cjs",
	logLevel: "warning",
}

if (args.has("--tests")) {
	await esbuild.build({
		...common,
		entryPoints: find("src", ".test.ts"),
		outdir: "out/test",
		outbase: "src",
		sourcemap: "inline",
	})
} else if (args.has("--integration")) {
	await esbuild.build({
		...common,
		entryPoints: find("src/test", ".integration.ts"),
		outdir: "out/test",
		external: ["vscode"],
	})
} else {
	const options = {
		...common,
		entryPoints: ["src/extension.ts"],
		outfile: "out/extension.js",
		external: ["vscode"],
		sourcemap: !args.has("--prod"),
		minify: args.has("--prod"),
	}
	if (args.has("--watch")) {
		const context = await esbuild.context(options)
		await context.watch()
	} else {
		await esbuild.build(options)
	}
}
