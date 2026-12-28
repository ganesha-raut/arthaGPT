// Use the browser's modal focus trap, with an in-app UI and explicit opt-in.
export function approve(message: string, signal?: AbortSignal, notice = false) {
  return new Promise<boolean>((resolve) => {
    if (signal?.aborted || document.querySelector("dialog.approval[open]"))
      return resolve(false);
    const sheet = document.createElement("dialog");
    sheet.className = "approval";
    sheet.setAttribute("aria-labelledby", "approval-title");
    sheet.setAttribute("aria-describedby", "approval-detail");
    sheet.innerHTML =
      '<section><h2 id="approval-title"></h2><pre id="approval-detail"></pre><footer><button autofocus>Cancel</button><button>Allow</button></footer></section>';
    sheet.querySelector("h2")!.textContent = notice
      ? "Artha"
      : "Approval required";
    sheet.querySelector("pre")!.textContent = message;
    const [cancel, allow] = sheet.querySelectorAll("button");
    const finish = (ok = false) => {
      signal?.removeEventListener("abort", stop);
      sheet.close();
      sheet.remove();
      resolve(ok);
    };
    const stop = () => finish();
    if (notice) {
      cancel.textContent = "Close";
      allow.hidden = true;
    }
    cancel.onclick = stop;
    allow.onclick = () => finish(!signal?.aborted);
    sheet.oncancel = (event) => {
      event.preventDefault();
      stop();
    };
    sheet.onclick = (event) => {
      if (event.target === sheet) stop();
    };
    document.body.append(sheet);
    sheet.showModal();
    signal?.addEventListener("abort", stop, { once: true });
  });
}
export function notifyUser(message: string) {
  return approve(message, undefined, true);
}
