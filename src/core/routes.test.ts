import * as assert from "node:assert/strict"
import { describe, it } from "node:test"
import {
	middleEllipsis,
	controllerPrefixes,
	findRoutes,
	routeFromAttributes,
	routeUrl,
	serverPort,
	usesVeb,
	withPrefixes,
} from "./routes"

const app = `module main

import veb

pub struct Context {
	veb.Context
}

pub struct App {
	veb.Controller
}

pub struct Admin {}

// The home page.
pub fn (app &App) index(mut ctx Context) veb.Result {
	return ctx.text('home')
}

@['/product/create'; post]
pub fn (app &App) create_product(mut ctx Context) veb.Result {
	return ctx.text('ok')
}

@[get; post]
pub fn (mut app App) login(mut ctx Context) !veb.Result {
	return ctx.text('login')
}

@['/user/:id']
pub fn (app &App) user(mut ctx Context, id int) veb.Result {
	return ctx.text('user')
}

pub fn (app &Admin) index(mut ctx Context) veb.Result {
	return ctx.text('admin')
}

@['/stats']
pub fn (app &Admin) stats(mut ctx Context) veb.Result {
	return ctx.text('stats')
}

pub fn (app &App) helper() string {
	return ''
}

const port = 8081

fn main() {
	mut app := &App{}
	mut admin := &Admin{}
	app.register_controller[Admin, Context]('/admin', mut admin)!
	veb.run[App, Context](mut app, port)
}
`

describe("routes", () => {
	it("knows a veb app", () => {
		assert.ok(usesVeb(app))
		assert.ok(usesVeb("import x.vweb\n"))
		assert.ok(!usesVeb("import os\n"))
	})

	it("reads attributes as veb does", () => {
		assert.deepEqual(routeFromAttributes("hello", []), { methods: ["GET"], path: "/hello" })
		assert.deepEqual(routeFromAttributes("index", []), { methods: ["GET"], path: "/" })
		assert.deepEqual(routeFromAttributes("x", ["/a", "post", "PUT", "host: 'Example.com'"]), {
			methods: ["POST", "PUT"],
			path: "/a",
			host: "example.com",
		})
		assert.deepEqual(routeFromAttributes("x", ["unsafe", "deprecated"]), {
			methods: ["GET"],
			path: "/x",
		})
	})

	it("lists the handlers, with controller prefixes", () => {
		const routes = withPrefixes(findRoutes(app, "main.v"), controllerPrefixes(app))
		assert.deepEqual(
			routes.map(
				(route) =>
					`${route.methods.join("|")} ${route.path} ${route.receiver}.${route.handler}`,
			),
			[
				"GET / App.index",
				"GET /admin/ Admin.index",
				"GET /admin/stats Admin.stats",
				"GET|POST /login App.login",
				"POST /product/create App.create_product",
				"GET /user/:id App.user",
			],
		)
		const login = routes.find((route) => route.handler === "login")
		assert.equal(
			app.split("\n")[login?.line ?? 0]?.slice(login?.character, (login?.character ?? 0) + 5),
			"login",
		)
	})

	it("finds the port and the URL of plain GET routes", () => {
		assert.equal(serverPort(app), 8081)
		assert.equal(
			serverPort("veb.run_at[App, Context](mut app, port: 9000, family: .ip)!"),
			9000,
		)
		assert.equal(serverPort("fn main() {}"), undefined)
		assert.equal(
			routeUrl("http://localhost:8081/", { path: "/login", methods: ["GET", "POST"] }),
			"http://localhost:8081/login",
		)
		assert.equal(
			routeUrl("http://localhost:8081", { path: "/user/:id", methods: ["GET"] }),
			undefined,
		)
		assert.equal(
			routeUrl("http://localhost:8081", { path: "/x", methods: ["POST"] }),
			undefined,
		)
	})
})

describe("middleEllipsis", () => {
	it("keeps a short text", () => {
		assert.equal(middleEllipsis("src/main.v:12", 40), "src/main.v:12")
	})

	it("cuts the middle of a long one, keeping both ends", () => {
		const cut = middleEllipsis("src/controllers/admin/settings/users_controller.v:120", 30)
		assert.equal(cut.length, 30)
		assert.ok(cut.startsWith("src/controllers"))
		assert.ok(cut.endsWith("ller.v:120"))
		assert.ok(cut.includes("…"))
	})
})
