const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");
const vm = require("node:vm");

const root = join(__dirname, "..");
const source = readFileSync(join(root, "js/main.js"), "utf8");
const command = "npx resp-vw install";
const apps = [
    {
        name: "Pluma",
        open: "https://micabahurlet.github.io/pluma-pdf/",
        repo: "https://github.com/MicaBahurlet/pluma-pdf",
    },
    {
        name: "Muda",
        open: "https://micabahurlet.github.io/muda-converter/",
        repo: "https://github.com/MicaBahurlet/muda-converter",
    },
];

function communitySection(html) {
    const match = html.match(/<section id="community"[\s\S]*?<\/section>/);
    assert.ok(match, "community section is present");
    return match[0];
}

function sectionOrder(html) {
    const otros = html.indexOf('id="OtrosTrabajos"');
    const community = html.indexOf('id="community"');
    assert.ok(otros >= 0 && community >= 0);
    assert.ok(community > otros, "#community follows #OtrosTrabajos");
}

function mount(lang, clipboardAvailable) {
    let textCopied;
    let click;
    let commandFocused = false;
    let commandSelected = false;
    const commandEl = {
        textContent: command,
        setAttribute() {},
        focus: () => { commandFocused = true; },
    };
    const button = {
        dataset: { copyCommand: command },
        textContent: lang === "es" ? "Copiar" : "Copy",
        classList: { contains: () => false },
        addEventListener: (event, listener) => {
            assert.equal(event, "click");
            click = listener;
        },
    };
    const status = { textContent: "", dataset: {} };
    const section = {
        querySelector: (selector) => {
            if (selector === ".community-feedback") return status;
            if (selector === ".community-command") return commandEl;
            if (selector === "button[data-copy-command]") return button;
            return null;
        },
    };
    const signal = new AbortController().signal;
    vm.runInNewContext(`${source}\ninitCommunityInstallCopy(signal);`, {
        signal,
        window: {
            setTimeout() {},
            clearTimeout() {},
            getSelection: () => ({
                removeAllRanges() {},
                addRange() { commandSelected = true; },
            }),
        },
        navigator: {
            clipboard: {
                async writeText(text) {
                    if (!clipboardAvailable) throw new Error("Permission denied");
                    textCopied = text;
                },
            },
        },
        document: {
            readyState: "loading",
            addEventListener() {},
            documentElement: { lang },
            querySelector: () => section,
            createRange: () => ({ selectNodeContents() {} }),
            createElement: () => ({ style: {}, select() {}, remove() {} }),
            body: { appendChild() {} },
            execCommand: () => false,
        },
    });
    return {
        button, commandEl, status,
        async copy() {
            await click();
            return { textCopied, commandFocused, commandSelected };
        },
    };
}

for (const [lang, file, labels] of [
    ["es", "index.html", { descriptions: ["Web app instalable para comprimir PDFs", "Web app instalable para convertir archivos"], open: "Abrir app", repo: "Ver repositorio", copy: "Copiar", npm: "Ver en npm" }],
    ["en", "EN/en.html", { descriptions: ["Installable web app to compress PDFs", "Installable web app to convert files"], open: "Open app", repo: "View repository", copy: "Copy", npm: "View on npm" }],
]) {
    test(`${lang}: community cards link to published apps and keep the npm command copyable`, async () => {
        const html = readFileSync(join(root, file), "utf8");
        const section = communitySection(html);
        sectionOrder(html);

        assert.equal(html.includes('id="community"'), true);
        assert.ok(!section.includes("data-copy-app"));
        assert.ok(!section.includes("Para Mac"));
        assert.ok(!section.includes("For Mac"));
        assert.ok(!/Xcode|Swift|Apple Silicon|Apple silicon|macOS 14/.test(section));
        assert.ok(!/community-install-guide|community-requirements|community-prompt-fallback/.test(section));
        assert.ok(section.includes(command));
        assert.ok(section.includes(`data-copy-command="${command}"`));
        assert.ok(section.includes(labels.copy));
        assert.ok(section.includes(labels.npm));
        assert.ok(section.includes('href="https://www.npmjs.com/package/resp-vw"'));
        for (const text of labels.descriptions) assert.ok(section.includes(`<p>${text}</p>`));
        assert.ok(!section.includes("community-platform"));
        assert.ok(section.includes(`aria-label="${labels.copy} ${command}"`));
        assert.ok(section.includes(`>${labels.open}</a>`));
        assert.ok(section.includes(`>${labels.repo}</a>`));

        for (const app of apps) {
            assert.ok(section.includes(`href="${app.open}"`));
            assert.ok(section.includes(`href="${app.repo}"`));
            assert.ok(!section.includes(`${app.repo}/tree/`));
            assert.ok(!section.includes(`${app.repo}/blob/`));
        }

        const normal = mount(lang, true);
        const copied = await normal.copy();
        assert.equal(copied.textCopied, command);
        assert.equal(normal.button.dataset.copied, "true");
        assert.equal(normal.status.dataset.error, undefined);
        assert.match(normal.status.textContent, lang === "es" ? /copiado/ : /copied/);

        const manual = mount(lang, false);
        const blocked = await manual.copy();
        assert.equal(blocked.textCopied, undefined);
        assert.equal(manual.button.dataset.copied, undefined);
        assert.equal(manual.status.dataset.error, "true");
        assert.ok(blocked.commandFocused && blocked.commandSelected);
        assert.match(manual.status.textContent, lang === "es" ? /seleccionado/ : /selected/);
    });
}

test("community install copy reuses writeClipboardText and drops Mac prompts", () => {
    assert.ok(source.includes("async function writeClipboardText"));
    assert.ok(source.includes("await writeClipboardText(command, signal)"));
    assert.ok(!source.includes("communityInstallPrompt"));
    assert.ok(!source.includes("install-local.sh"));
    assert.ok(!source.includes("Xcode"));
    assert.ok(!source.includes("initCommunityInstallCopy(signal);") || source.includes("function initCommunityInstallCopy"));
});
