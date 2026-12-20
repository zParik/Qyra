import { describe, it, expect, beforeEach, vi } from "vitest";
import { mockCommand } from "../../test/mockTauri";
import { triggerPrint, usePrintJob } from "./PrintPanel";

describe("triggerPrint", () => {
  beforeEach(() => {
    usePrintJob.setState({ job: null, cancel: null });
    document.getElementById("print-root")?.remove();
  });

  it("prints natively when the backend can, leaving the window's document alone", async () => {
    mockCommand("print_pdf", true);
    await triggerPrint("/docs/a.pdf");
    expect(document.getElementById("print-root")).toBeNull();
    expect(usePrintJob.getState().job).toBeNull();
  });

  it("asks the qyra scheme for every page instead of rendering them here", async () => {
    mockCommand("print_pdf", false);
    mockCommand("get_page_count", 3);
    const print = vi.spyOn(window, "print").mockImplementation(() => {});

    const job = triggerPrint("/docs/a b.pdf");
    const imgs = () => Array.from(document.querySelectorAll("#print-root img"));
    await vi.waitFor(() => expect(imgs()).toHaveLength(3));
    expect(usePrintJob.getState().job).toEqual({ name: "a b.pdf", done: 0, total: 3 });
    imgs()[0].dispatchEvent(new Event("load"));
    expect(usePrintJob.getState().job?.done).toBe(1);
    expect(print).not.toHaveBeenCalled();
    imgs().slice(1).forEach((img) => img.dispatchEvent(new Event("load")));
    await job;

    const srcs = imgs().map((i) => i.getAttribute("src"));
    expect(srcs).toHaveLength(3);
    expect(srcs[0]).toMatch(/\/print\/1\?path=%2Fdocs%2Fa%20b\.pdf/);
    expect(srcs[2]).toMatch(/\/print\/3\?/);
    // The window itself is printed, with the pages in its own document: a
    // hidden frame's print() put the app window on paper under WebView2.
    expect(print).toHaveBeenCalledOnce();
    expect(document.querySelector("iframe")).toBeNull();
    expect(document.getElementById("print-root")?.parentElement).toBe(document.body);
    expect(usePrintJob.getState().job).toBeNull();
    // Closing the dialog takes the pages out again.
    window.dispatchEvent(new Event("afterprint"));
    expect(document.getElementById("print-root")).toBeNull();
    vi.restoreAllMocks();
  });

  it("runs one job at a time", async () => {
    mockCommand("print_pdf", false);
    let release: (n: number) => void = () => {};
    mockCommand("get_page_count", () => new Promise<number>((r) => { release = r; }));
    const first = triggerPrint("/a.pdf");
    await triggerPrint("/b.pdf");
    expect(usePrintJob.getState().job?.name).toBe("a.pdf");
    usePrintJob.getState().cancel?.();
    release(1);
    await first;
    expect(usePrintJob.getState().job).toBeNull();
    expect(document.getElementById("print-root")).toBeNull();
  });
});
