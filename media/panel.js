// The side panel: tab switching and the buttons. The host runs the commands
// and remembers the last tab and the last button used.
const vscode = acquireVsCodeApi()

function selectTab(tab) {
	for (const other of document.querySelectorAll('[role="tab"]')) {
		other.setAttribute("aria-selected", String(other.dataset.tab === tab))
	}
	for (const page of document.querySelectorAll('[role="tabpanel"]')) {
		page.hidden = page.id !== `page-${tab}`
	}
}

for (const button of document.querySelectorAll('[role="tab"]')) {
	button.addEventListener("click", () => {
		selectTab(button.dataset.tab)
		vscode.postMessage({ type: "tab", tab: button.dataset.tab })
	})
}

for (const button of document.querySelectorAll("[data-action]")) {
	button.addEventListener("click", () => {
		vscode.postMessage({ type: "action", action: button.dataset.action })
	})
}

for (const button of document.querySelectorAll("[data-profile]")) {
	button.addEventListener("click", () => vscode.postMessage({ type: "profile" }))
}

for (const button of document.querySelectorAll("[data-doctor]")) {
	button.addEventListener("click", () => {
		vscode.postMessage({ type: "doctor", op: button.dataset.doctor })
	})
}

for (const button of document.querySelectorAll("[data-module]")) {
	button.addEventListener("click", () => {
		vscode.postMessage({ type: "module", op: button.dataset.module, name: button.dataset.name })
	})
}

for (const button of document.querySelectorAll("[data-repo]")) {
	button.addEventListener("click", () =>
		vscode.postMessage({ type: "repo", repo: button.dataset.repo }),
	)
}

window.addEventListener("message", (event) => {
	// Messages come only from the editor that owns this webview.
	if (event.origin !== window.origin && !event.origin.startsWith("vscode-webview://")) return
	if (event.data?.type === "last") {
		for (const button of document.querySelectorAll("[data-action]")) {
			button.classList.toggle("last", button.dataset.action === event.data.action)
		}
	}
})
