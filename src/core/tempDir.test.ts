import * as assert from "node:assert/strict"
import * as fs from "node:fs"
import * as os from "node:os"
import { describe, it } from "node:test"
import { tempDir } from "./tempDir"

describe("tempDir", () => {
	it("is the temporary folder by its long name", () => {
		assert.equal(tempDir(), fs.realpathSync.native(os.tmpdir()))
		assert.ok(!/~\d/.test(tempDir()), tempDir())
	})
})
