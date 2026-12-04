// The About page: its buttons, and Veasel, the V mascot, running along the
// track. It gallops across, stops to sniff, sometimes dozes, turns at the
// edges, and hops with a line of its own when clicked.
const vscode = acquireVsCodeApi()

for (const button of document.querySelectorAll("[data-go]")) {
	button.addEventListener("click", () => vscode.postMessage({ type: button.dataset.go }))
}

const track = document.querySelector(".track")
const runner = document.querySelector(".runner")
const quiet = window.matchMedia("(prefers-reduced-motion: reduce)").matches

const jokes = [
	"v run . finished before you blinked.",
	"I compile myself in under a second.",
	"No null. No undefined. Just V.",
	"Have you tried v fmt today?",
	"Weasels don't segfault. Mostly.",
	"Hot reload? I'm always hot.",
	"println('squeak!')",
	"I smell an unused import...",
	"One way to do things. Mine.",
]

if (track && runner && !quiet) {
	const speed = 230 // pixels a second
	let x = track.clientWidth + 40
	let direction = -1 // the drawing faces left
	let state = "run"
	let stopAt = pickStop()
	let last = performance.now()
	let lastDust = 0
	let busy = false

	function pickStop() {
		const width = track.clientWidth
		return width * (0.25 + Math.random() * 0.5)
	}

	function setState(next) {
		state = next
		runner.dataset.state = next
	}

	function puff(className, text, dx, dy) {
		const node = document.createElement("span")
		node.className = className
		if (text) node.textContent = text
		const nose = direction < 0 ? x + 8 : x + runner.offsetWidth - 8
		const back = direction < 0 ? x + runner.offsetWidth - 30 : x + 30
		node.style.left = `${(className === "dust" ? back : nose) + (dx ?? 0)}px`
		node.style.bottom = `${dy ?? 0}px`
		if (className === "dust") node.style.setProperty("--drift", `${-direction * 30}px`)
		track.appendChild(node)
		node.addEventListener("animationend", () => node.remove())
	}

	function sniff() {
		setState("sniff")
		let count = 0
		const timer = setInterval(() => {
			puff("word", count % 2 ? "sniff" : "snf", Math.random() * 16 - 8, 70)
			if (++count === 4) clearInterval(timer)
		}, 450)
		setTimeout(() => {
			if (Math.random() < 0.35) {
				doze()
			} else {
				stopAt = undefined
				setState("run")
			}
		}, 2200)
	}

	function doze() {
		setState("doze")
		let count = 0
		const timer = setInterval(() => {
			puff("word zzz", "z", 20 + count * 6, 80)
			if (++count === 3) clearInterval(timer)
		}, 600)
		setTimeout(() => {
			stopAt = undefined
			setState("run")
		}, 2600)
	}

	runner.addEventListener("click", () => {
		if (busy) return
		busy = true
		const before = state
		setState("hop")
		const bubble = document.createElement("span")
		bubble.className = "bubble"
		bubble.textContent = jokes[Math.floor(Math.random() * jokes.length)]
		bubble.style.left = `${Math.max(8, Math.min(x, track.clientWidth - 240))}px`
		track.appendChild(bubble)
		setTimeout(() => bubble.remove(), 2600)
		setTimeout(() => {
			busy = false
			setState(before === "hop" ? "run" : before)
		}, 900)
	})

	function frame(now) {
		const seconds = Math.min((now - last) / 1000, 0.05)
		last = now
		if (state === "run") {
			const before = x
			x += direction * speed * seconds
			if (now - lastDust > 140) {
				lastDust = now
				puff("dust", "", Math.random() * 10, 2)
			}
			if (stopAt !== undefined && (before - stopAt) * (x - stopAt) <= 0) sniff()
			const width = track.clientWidth
			if (direction < 0 && x < -runner.offsetWidth - 20) {
				direction = 1
				stopAt = pickStop()
			} else if (direction > 0 && x > width + 20) {
				direction = -1
				stopAt = pickStop()
			}
		}
		runner.style.transform = `translateX(${x}px) scaleX(${-direction})`
		requestAnimationFrame(frame)
	}

	setState("run")
	requestAnimationFrame(frame)
}
