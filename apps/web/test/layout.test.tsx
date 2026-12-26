import { runInNewContext } from "node:vm";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import RootLayout, { metadata, viewport } from "@/app/layout";

function renderLayout() {
    const html = renderToStaticMarkup(<RootLayout>Notebook</RootLayout>);
    return new DOMParser().parseFromString(html, "text/html");
}

it("publishes the PWA manifest, app title and PNG touch icon while allowing zoom", () => {
    const page = renderLayout();
    expect(page.documentElement.lang).toBe("zh-CN");
    expect(page.body.textContent).toContain("Notebook");
    expect(page.querySelector('link[rel="apple-touch-icon"]')?.getAttribute("href")).toBe("/icons/icon-192.png");
    expect(metadata).toMatchObject({
        title: "LogosNote - Your External Brain", manifest: "/manifest.json",
        appleWebApp: { capable: true, title: "LogosNote" },
    });
    expect(viewport).toMatchObject({ width: "device-width", initialScale: 1 });
    expect(viewport.userScalable).not.toBe(false);
    expect(viewport.maximumScale).toBeUndefined();
});

it.each(["web", "tauri", "unsupported"])("runs the rendered SW bootstrap in %s", async host => {
    const script = renderLayout().querySelector("script")!.textContent;
    const register = vi.fn().mockResolvedValue({});
    const browser = new EventTarget();
    if (host === "tauri") Object.assign(browser, { __TAURI_INTERNALS__: {} });
    const navigator = host === "unsupported" ? {} : { serviceWorker: { register } };
    runInNewContext(script, { window: browser, navigator });
    expect(register).not.toHaveBeenCalled();
    browser.dispatchEvent(new Event("load"));
    if (host === "web") {
        expect(register).toHaveBeenCalledExactlyOnceWith("/sw.js");
    } else {
        expect(register).not.toHaveBeenCalled();
    }
});
