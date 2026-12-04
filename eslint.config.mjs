// ESLint flat config for the TypeScript sources (`npm run lint`).
import tseslint from "typescript-eslint"

export default tseslint.config({
	files: ["src/**/*.ts", "webview/**/*.ts"],
	extends: [tseslint.configs.recommended],
	rules: {
		"@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_" }],
	},
})
