import { invoke } from "@tauri-apps/api/core";
import { create } from "zustand";
import { printUrl } from "../../render/renderClient";

/** The print job being prepared, shown as a toast. One job at a time. */
interface PrintJob {
  name: string;
  done: number;
  total: number;
}

interface PrintState {
  job: PrintJob | null;
  cancel: (() => void) | null;
}

export const usePrintJob = create<PrintState>(() => ({ job: null, cancel: null }));

const PRINT_ROOT_ID = "print-root";

/** A print dialog is open or a job is being prepared. */
let busy = false;

/**
 * Print a PDF. On Linux the backend opens GTK's print dialog and renders each
 * page as it prints. Elsewhere the pages go through the webview's dialog.
 */
export async function triggerPrint(path: string): Promise<void> {
  if (busy) return;
  busy = true;
  try {
    if (await invoke<boolean>("print_pdf", { path })) return;
    await printInWebview(path, path.split(/[\\/]/).pop() ?? path);
  } catch (e) {
    console.error("print failed", e);
  } finally {
    busy = false;
  }
}

/**
 * Print through the webview's own dialog (Windows). The pages go into the
 * window's document and the window is printed; styles.css leaves only
 * #print-root on paper. Calling print() on a hidden frame instead put one page
 * of the app window on paper under WebView2.
 */
async function printInWebview(path: string, name: string): Promise<void> {
  usePrintJob.setState({ job: { name, done: 0, total: 0 } });
  let cancelled = false;
  // A dialog that never reported closing leaves its pages behind.
  document.getElementById(PRINT_ROOT_ID)?.remove();
  const root = document.createElement("div");
  root.id = PRINT_ROOT_ID;
  root.setAttribute("aria-hidden", "true");
  const cleanup = () => {
    root.remove();
    usePrintJob.setState({ job: null, cancel: null });
  };
  usePrintJob.setState({
    cancel: () => {
      cancelled = true;
      cleanup();
    },
  });

  try {
    const total = await invoke<number>("get_page_count", { path });
    if (cancelled) return;
    usePrintJob.setState({ job: { name, done: 0, total } });

    let done = 0;
    const loaded: Promise<void>[] = [];
    for (let page = 1; page <= total; page++) {
      const img = document.createElement("img");
      img.alt = "";
      loaded.push(
        new Promise<void>((resolve) => {
          img.onload = img.onerror = () => {
            done += 1;
            if (!cancelled) usePrintJob.setState({ job: { name, done, total } });
            resolve();
          };
        }),
      );
      img.src = printUrl(path, page);
      const sheet = document.createElement("div");
      sheet.className = "print-page";
      sheet.appendChild(img);
      root.appendChild(sheet);
    }
    document.body.appendChild(root);
    await Promise.all(loaded);
    if (cancelled) return;

    usePrintJob.setState({ job: null, cancel: null });
    window.addEventListener("afterprint", () => root.remove(), { once: true });
    window.print();
  } catch (e) {
    console.error("print failed", e);
    cleanup();
  }
}
