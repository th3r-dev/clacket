// Clacket settings window. Talks only to Clacket's own Rust commands over IPC.
const { invoke } = window.__TAURI__.core;
const { listen } = window.__TAURI__.event;
const $ = (id) => document.getElementById(id);
const h = (tag, attrs = {}, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v == null) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "text") el.textContent = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  el.append(...kids.flat().filter((k) => k != null));
  return el;
};

let S = null; // last state from get_state
const selected = new Set();
let focusCode = "KeyA";

const FX_LABELS = {
  "mouse:left": "Left click", "mouse:right": "Right click", "mouse:middle": "Middle click", "mouse:up": "Button release",
  scroll: "Scroll tick", move: "Movement", tap: "Tap", tap2: "Two-finger tap", swipe: "Swipe", pinch: "Pinch",
};
const DEVICE_LABELS = {
  usb_storage: "USB storage", phone: "Phone", input: "Keyboard or mouse", audio: "Audio device", usb_other: "Other USB",
  charger: "Charger", headphones: "Headphones", display: "Display", sd_card: "SD card",
};

// ---------- commands ----------
async function call(cmd, args, errorEl) {
  try {
    if (errorEl) errorEl.textContent = "";
    return await invoke(cmd, args);
  } catch (e) {
    if (e === "PRO_REQUIRED") openUpgrade();
    else if (errorEl) errorEl.textContent = e;
    else banner(String(e), null);
    throw e;
  }
}
const quiet = (p) => p.catch(() => {});

async function refresh() {
  S = await invoke("get_state");
  render();
}

// ---------- rendering ----------
function render() {
  const s = S.settings;
  document.documentElement.classList.toggle("mac", S.platform === "macos");
  $("enabled").checked = s.enabled;
  $("enabled-text").textContent = s.enabled ? "On" : "Off";
  $("pro-badge").hidden = !S.pro;
  $("version").textContent = `Clacket ${S.version}`;
  renderPermissions();
  renderPause();
  document.body.classList.toggle("is-pro", S.pro);

  $("preset").replaceChildren(...s.presets.map((p) => h("option", { value: p.name, selected: p.name === s.active_preset, text: p.name })));
  // presets are Pro; free users see a single Default and no preset buttons
  document.querySelector(".preset-actions").hidden = !S.pro;
  $("preset").disabled = !S.pro && s.presets.length < 2;
  $("preset-rename").disabled = $("preset-delete").disabled = s.active_preset === "Default";

  renderBanners();
  renderStatus();
  renderKeyboard();
  renderSide();
  renderMouse();
  renderSound();
}

function banner(text, action) {
  $("banners").append(h("div", { class: "banner", role: "status" }, h("p", { text }), action));
}

function stateBanner(icon, word, detail, action, blocking) {
  $("banners").append(h("div", { class: "banner state" + (blocking ? " blocking" : ""), role: "status", title: detail },
    fa(icon), h("p", {}, h("strong", { text: word }), h("span", { class: "vh", text: ". " + detail })), action));
}

function renderBanners() {
  $("banners").replaceChildren();
  const mac = S.platform === "macos";
  if (S.needs_relaunch) {
    stateBanner("restart", "Restart needed", "Input Monitoring is on, but macOS wants Clacket restarted before it can hear your keys.",
      h("button", { class: "primary", text: "Relaunch", onclick: () => quiet(invoke("relaunch")) }), true);
  } else if (!S.input_ok && mac) {
    stateBanner("lock", "Allow Input Monitoring", "Clacket can't hear your keys. Turn on Clacket in System Settings › Privacy & Security › Input Monitoring. Sounds start the moment you do.",
      h("div", { class: "banner-actions" },
        h("button", { class: "primary", text: "Open Settings", onclick: openPermissions }),
        h("button", { class: "link", text: "Reset", title: "Already on? Clears Clacket's old entry, which can stop matching after an update, and asks again", onclick: resetPermission })), true);
  } else if (!S.input_ok) {
    banner(S.platform === "linux"
      ? "Clacket can't read input devices. Add your user to the input group, then log out and back in."
      : "Clacket can't hear your keys. Restart Clacket.", null);
  }
  if (S.input_ok && S.secure_input) {
    stateBanner("secure", "Secure Input on", "macOS hides every key from Clacket while a password field or Terminal's Secure Keyboard Entry is active. Sounds come back when it's off.", null);
  }
  if (!S.has_output) stateBanner("mute", "No speakers", "No output device found. Connect speakers or headphones.", null);
  if (S.license_note) banner(S.license_note, null);
}

// Privacy guard: apps where keys are dropped inside the hook, plus what this platform can tell.
function renderPause() {
  const apps = S.settings.pause_apps;
  const save = (list) => opt("pause_apps", list);
  const fields = { macos: "Password fields pause too, when your Mac turns on Secure Input.",
    windows: "Windows password boxes pause too. Password fields inside browsers aren't covered.",
    linux: "" }[S.platform] || "";
  $("pause-why").textContent = !S.app_detection
    ? "On Wayland, apps can't see which window is in front, so this list can't work here."
    : `Keys typed in these apps never reach Clacket. ${fields}`.trim();
  $("pause-list").replaceChildren(...apps.map((a) => h("li", {},
    h("span", { text: a }),
    h("button", { text: "×", title: "Remove", "aria-label": `Stop pausing in ${a}`,
      onclick: () => save(apps.filter((x) => x !== a)) }))));
  const has = new Set(apps.map((a) => a.toLowerCase()));
  $("pause-seen").replaceChildren(...S.seen_apps
    .filter((a) => !has.has(a.toLowerCase()) && a.toLowerCase() !== "clacket")
    .map((a) => h("option", { value: a })));
}

// macOS permissions, each with its state and a way to grant it. Settings re-reads them when the
// window regains focus, so coming back from System Settings shows the change.
function renderPermissions() {
  const mac = S.platform === "macos";
  $("permissions").hidden = !mac;
  if (!mac) return;
  const row = (name, why, on, grant, steps) => h("li", { class: "perm" + (on ? " on" : "") },
    h("span", { class: "dot", "aria-hidden": "true" }),
    h("span", { class: "perm-text" }, h("strong", { text: name }), h("span", { class: "hint", text: why }),
      !on && steps ? h("span", { class: "hint perm-steps", text: steps }) : null),
    on ? h("span", { class: "perm-state", text: "On" })
       : h("button", { text: "Grant", "aria-label": `Grant ${name}`, onclick: grant }));
  // macOS 27 renamed Accessibility's control grant and gave it a scope; Cleaning mode locks keys
  // in whatever app is in front, so it needs the whole-Mac scope
  const ax = S.protection_override
    ? ["System & App Protection Override", "Locks the keys in Cleaning mode.",
       "Click Grant, add Clacket with +, then choose Override System Protections."]
    : ["Accessibility", "Locks the keys in Cleaning mode."];
  $("perm-rows").replaceChildren(
    row("Input Monitoring", "Plays a sound as you type.", S.input_ok, openPermissions),
    row(ax[0], ax[1], S.accessibility, async () => { await quiet(invoke("request_accessibility")); refresh(); }, ax[2]));
}

// Asks GitHub for the latest release only when clicked, never in the background.
$("check-update").addEventListener("click", async () => {
  const btn = $("check-update"), out = $("update-out");
  btn.disabled = true;
  out.textContent = "Checking…";
  try {
    const r = await invoke("check_update");
    out.replaceChildren(...(r.newer
      ? [`${r.latest} is out. `, h("button", { class: "link", text: "Download", onclick: () => quiet(invoke("open_link", { which: "release" })) })]
      : ["You're up to date."]));
  } catch (e) {
    out.textContent = String(e);
  }
  btn.disabled = false;
});

function openPermissions() {
  quiet(invoke("request_permission"));
  quiet(invoke("open_link", { which: "permissions" }));
}

async function resetPermission() {
  try {
    await invoke("reset_permission");
    openPermissions();
    refresh();
  } catch (e) {
    banner(String(e), null);
  }
}

function renderStatus() {
  const hearing = S.input_ok && !S.secure_input && S.settings.enabled;
  const el = $("status");
  el.classList.toggle("ok", hearing);
  $("status-text").textContent = !S.settings.enabled ? "Muted"
    : S.needs_relaunch ? "Relaunch needed"
    : !S.input_ok ? "Not hearing keys"
    : S.secure_input ? "Secure Input on"
    : !S.has_output ? "No speakers"
    : "Listening";
}

// ----- keyboard -----
function layoutId() { return S.settings.layout_override || S.detected_layout; }

function renderKeyboard() {
  const id = layoutId();
  $("layout-name").textContent = `${id.toUpperCase()}${S.settings.layout_override ? "" : ", detected"}`;
  $("layout-select").value = S.settings.layout_override || "";
  const custom = new Set(Object.keys(currentSounds()).filter((k) => k.startsWith("key:")).map((k) => k.slice(4)));
  const main = h("div", { class: "block" });
  const nav = h("div", { class: "block" });
  S.layouts[id].forEach((row, i) => {
    const [left, right = ""] = row.split("|");
    main.append(rowEl(left, i, custom));
    nav.append(rowEl(right, i, custom));
  });
  $("keyboard").replaceChildren(main, nav);
  sizeKeyboard();
}

function rowEl(tokens, i, custom) {
  const row = h("div", { class: "krow" + (i === 0 ? " fn" : ""), role: "row" });
  for (const tok of tokens.trim().split(/\s+/).filter(Boolean)) {
    const [code, w = "1"] = tok.split(":");
    if (code === "_") { const g = h("span", { class: "gap" }); g.style.setProperty("--w", w); row.append(g); continue; }
    const label = legend(code);
    const isCustom = custom.has(code);
    const long = [...label].length > 3 && +w < 1.5;
    const k = h("button", {
      class: "key" + (isCustom ? " custom" : "") + (long ? " long" : ""), role: "gridcell", "data-code": code,
      "aria-label": `${label}${isCustom ? ", custom sound" : ""}`,
      "aria-selected": selected.has(code) ? "true" : "false",
      tabindex: code === focusCode ? "0" : "-1",
      title: label, text: label,
      onclick: (e) => pick(code, e.shiftKey || e.metaKey || e.ctrlKey),
    });
    k.style.setProperty("--w", w);
    row.append(k);
  }
  return row;
}

// modifier legends as printed on this platform's keyboards (display only)
const PLATFORM_LEGENDS = {
  macos: { MetaLeft: "⌘", MetaRight: "⌘", AltLeft: "⌥", AltRight: "⌥", ControlLeft: "⌃", ControlRight: "⌃", Backspace: "⌫", Enter: "return", ShiftLeft: "⇧", ShiftRight: "⇧", CapsLock: "⇪", Tab: "⇥", Escape: "esc" },
  windows: { MetaLeft: "Win", MetaRight: "Win" },
};
function legend(code) { return PLATFORM_LEGENDS[S.platform]?.[code] ?? S.labels[code] ?? code; }

function sizeKeyboard() {
  const kb = $("keyboard");
  const units = 15 + 0.35 + 3.2; // main block + gap + nav cluster
  const u = Math.max(22, Math.min(52, kb.clientWidth / units / 1.1));
  kb.style.setProperty("--u", `${u}px`);
}
new ResizeObserver(() => S && sizeKeyboard()).observe(document.documentElement);

function pick(code, add) {
  if (!add) selected.clear();
  if (add && selected.has(code)) selected.delete(code); else selected.add(code);
  focusCode = code;
  renderKeyboard();
  renderSide();
  document.querySelector(`.key[data-code="${code}"]`)?.focus();
}

// arrow keys move between keys by position; Space/Enter selects (Shift adds)
$("keyboard").addEventListener("keydown", (e) => {
  const keys = [...document.querySelectorAll(".key")];
  const cur = document.activeElement;
  if (!cur?.classList.contains("key")) return;
  if (e.key === " " || e.key === "Enter") { e.preventDefault(); pick(cur.dataset.code, e.shiftKey); return; }
  const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (!dir) return;
  e.preventDefault();
  const r = cur.getBoundingClientRect();
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  let best = null, bestD = Infinity;
  for (const k of keys) {
    if (k === cur) continue;
    const b = k.getBoundingClientRect();
    const dx = b.left + b.width / 2 - cx, dy = b.top + b.height / 2 - cy;
    if (dir[0] && (Math.sign(dx) !== dir[0] || Math.abs(dy) > r.height / 2)) continue;
    if (dir[1] && (Math.sign(dy) !== dir[1] || Math.abs(dy) < r.height / 2)) continue;
    const d = Math.abs(dx) + Math.abs(dy) * 3;
    if (d < bestD) { bestD = d; best = k; }
  }
  if (best) {
    cur.tabIndex = -1; best.tabIndex = 0; best.focus(); focusCode = best.dataset.code;
  }
});

function currentSounds() {
  const p = S.settings.presets.find((p) => p.name === S.settings.active_preset);
  return p ? p.sounds : {};
}
function baseSwitch() {
  return S.settings.presets.find((p) => p.name === S.settings.active_preset)?.base_switch ?? "cream";
}
function switchLabel(id) { return S.switches.find((s) => s.id === id)?.label ?? id; }

function describe(ref) {
  if (!ref) return `${switchLabel(baseSwitch())} (switch default)`;
  if (ref.file) return "Your file";
  const parts = ref.builtin.split("/");
  const sw = parts[0], clip = parts[parts.length - 1];
  if (sw === "fx") return `Clacket ${clip.replace(/_/g, " ")}`;
  const clipName = { GENERIC_R0: "press", SPACE: "space bar", ENTER: "enter", BACKSPACE: "backspace" }[clip] ?? clip;
  return `${switchLabel(sw)}, ${clipName}`;
}

/** <select> of every sound: default, then built-in clips grouped by switch, then fx. */
function soundSelect(currentRef, onchange, label) {
  const opts = [h("option", { value: "", text: "Default" })];
  const groups = {};
  for (const n of S.builtin) {
    const [sw] = n.split("/");
    if (n.includes("GENERIC_R") && !n.endsWith("GENERIC_R0")) continue;
    (groups[sw] ??= []).push(n);
  }
  for (const [sw, names] of Object.entries(groups)) {
    const g = h("optgroup", { label: sw === "fx" ? "Clacket effects" : switchLabel(sw) });
    for (const n of names) g.append(h("option", { value: n, text: describe({ builtin: n }), selected: currentRef?.builtin === n }));
    opts.push(g);
  }
  if (currentRef?.file) opts.push(h("option", { value: "__file", text: "Your file", selected: true }));
  return h("select", { "aria-label": label, onchange: (e) => onchange(e.target.value) }, opts);
}

function renderSide() {
  const side = $("side");
  if (!selected.size) {
    side.replaceChildren(h("h3", { text: "Pick a key" }), h("span", { class: "pick-ico", title: "Press a key or click one on the keyboard" }, fa("keyboard"), fa("tap")), h("p", { class: "vh", text: "Press a key on your keyboard or click one here." }));
    return;
  }
  const codes = [...selected];
  const title = codes.length === 1 ? legend(codes[0]) : `${codes.length} keys`;
  if (!S.pro) {
    side.replaceChildren(
      h("h3", { text: title }),
      h("p", { class: "now pro-line", title: "Give each key its own sound with Clacket Pro, $5 once." }, fa("lock"), h("span", { text: "Pro" })),
      h("div", { class: "stack" },
        h("button", { class: "primary", text: "Upgrade – $5", onclick: () => quiet(invoke("open_link", { which: "buy" })) }),
        h("button", { text: "I have a key", onclick: openUpgrade })),
    );
    return;
  }
  const ids = codes.map((c) => "key:" + c);
  const sounds = currentSounds();
  const refs = ids.map((i) => sounds[i]);
  const same = refs.every((r) => JSON.stringify(r) === JSON.stringify(refs[0]));
  const err = h("p", { class: "error", role: "alert" });
  side.replaceChildren(
    h("h3", { text: title }),
    h("p", { class: "now", text: same ? describe(refs[0]) : "Mixed sounds" }),
    h("div", { class: "stack" },
      soundSelect(same ? refs[0] : null, (v) => {
        if (v === "__file") return;
        quiet(call("set_sound", { ids, sound: v ? { builtin: v } : null }, err).then(() => quiet(call("preview", { event: ids[0] }))));
      }, `Sound for ${title}`),
      h("button", { text: "Choose file…", onclick: () => quiet(call("import_sound", { ids }, err)) }),
      h("button", { text: "Preview", onclick: () => quiet(call("preview", { event: ids[0] }, err)) }),
      h("button", { text: "Reset to default", disabled: refs.every((r) => !r), onclick: () => quiet(call("set_sound", { ids, sound: null }, err)) }),
      err),
  );
}

// ----- mouse & devices -----
// ----- mouse & devices: icon tiles -----
const FX_FEEL = {
  "mouse:left": "Left click", "mouse:right": "Right click", "mouse:middle": "Middle click",
  "mouse:up": "Button release", scroll: "Scroll tick", move: "Pointer movement",
  tap: "Tap to click", tap2: "Two-finger tap", swipe: "Swipe", pinch: "Pinch",
};
const FA = {"mouse": ["0 0 384 512", "M0 192l176 0L176 0 160 0C71.6 0 0 71.6 0 160l0 32zm0 32L0 352c0 88.4 71.6 160 160 160l64 0c88.4 0 160-71.6 160-160l0-128-192 0L0 224zm384-32l0-32C384 71.6 312.4 0 224 0L208 0l0 192 176 0z"], "scroll": ["0 0 320 512", "M182.6 9.4c-12.5-12.5-32.8-12.5-45.3 0l-96 96c-12.5 12.5-12.5 32.8 0 45.3s32.8 12.5 45.3 0L128 109.3l0 293.5L86.6 361.4c-12.5-12.5-32.8-12.5-45.3 0s-12.5 32.8 0 45.3l96 96c12.5 12.5 32.8 12.5 45.3 0l96-96c12.5-12.5 12.5-32.8 0-45.3s-32.8-12.5-45.3 0L192 402.7l0-293.5 41.4 41.4c12.5 12.5 32.8 12.5 45.3 0s12.5-32.8 0-45.3l-96-96z"], "move": ["0 0 320 512", "M0 55.2L0 426c0 12.2 9.9 22 22 22c6.3 0 12.4-2.7 16.6-7.5L121.2 346l58.1 116.3c7.9 15.8 27.1 22.2 42.9 14.3s22.2-27.1 14.3-42.9L179.8 320l118.1 0c12.2 0 22.1-9.9 22.1-22.1c0-6.3-2.7-12.3-7.4-16.5L38.6 37.9C34.3 34.1 28.9 32 23.2 32C10.4 32 0 42.4 0 55.2z"], "tap": ["0 0 448 512", "M128 40c0-22.1 17.9-40 40-40s40 17.9 40 40l0 148.2c8.5-7.6 19.7-12.2 32-12.2c20.6 0 38.2 13 45 31.2c8.8-9.3 21.2-15.2 35-15.2c25.3 0 46 19.5 47.9 44.3c8.5-7.7 19.8-12.3 32.1-12.3c26.5 0 48 21.5 48 48l0 48 0 16 0 48c0 70.7-57.3 128-128 128l-16 0-64 0-.1 0-5.2 0c-5 0-9.9-.3-14.7-1c-55.3-5.6-106.2-34-140-79L8 336c-13.3-17.7-9.7-42.7 8-56s42.7-9.7 56 8l56 74.7L128 40zM240 304c0-8.8-7.2-16-16-16s-16 7.2-16 16l0 96c0 8.8 7.2 16 16 16s16-7.2 16-16l0-96zm48-16c-8.8 0-16 7.2-16 16l0 96c0 8.8 7.2 16 16 16s16-7.2 16-16l0-96c0-8.8-7.2-16-16-16zm80 16c0-8.8-7.2-16-16-16s-16 7.2-16 16l0 96c0 8.8 7.2 16 16 16s16-7.2 16-16l0-96z"], "tap2": ["0 0 512 512", "M224 0c17.7 0 32 14.3 32 32l0 208-64 0 0-208c0-17.7 14.3-32 32-32zm96 160c17.7 0 32 14.3 32 32l0 64c0 17.7-14.3 32-32 32s-32-14.3-32-32l0-64c0-17.7 14.3-32 32-32zm64 64c0-17.7 14.3-32 32-32s32 14.3 32 32l0 64c0 17.7-14.3 32-32 32s-32-14.3-32-32l0-64zM93.3 51.2L175.9 240l-69.9 0L34.7 76.8C27.6 60.6 35 41.8 51.2 34.7s35.1 .3 42.1 16.5zm27 221.3l-.2-.5 69.9 0 26.1 0c22.1 0 40 17.9 40 40s-17.9 40-40 40l-56 0c-8.8 0-16 7.2-16 16s7.2 16 16 16l56 0c39.8 0 72-32.2 72-72l0-.6c9.4 5.4 20.3 8.6 32 8.6c13.2 0 25.4-4 35.6-10.8c8.7 24.9 32.5 42.8 60.4 42.8c11.7 0 22.6-3.1 32-8.6l0 8.6c0 88.4-71.6 160-160 160l-61.7 0c-42.4 0-83.1-16.9-113.1-46.9l-11.6-11.6C77.5 429.5 64 396.9 64 363l0-27c0-32.7 24.6-59.7 56.3-63.5z"], "swipe": ["0 0 512 512", "M406.6 374.6l96-96c12.5-12.5 12.5-32.8 0-45.3l-96-96c-12.5-12.5-32.8-12.5-45.3 0s-12.5 32.8 0 45.3L402.7 224l-293.5 0 41.4-41.4c12.5-12.5 12.5-32.8 0-45.3s-32.8-12.5-45.3 0l-96 96c-12.5 12.5-12.5 32.8 0 45.3l96 96c12.5 12.5 32.8 12.5 45.3 0s12.5-32.8 0-45.3L109.3 288l293.5 0-41.4 41.4c-12.5 12.5-12.5 32.8 0 45.3s32.8 12.5 45.3 0z"], "pinch": ["0 0 512 512", "M344 0L488 0c13.3 0 24 10.7 24 24l0 144c0 9.7-5.8 18.5-14.8 22.2s-19.3 1.7-26.2-5.2l-39-39-87 87c-9.4 9.4-24.6 9.4-33.9 0l-32-32c-9.4-9.4-9.4-24.6 0-33.9l87-87L327 41c-6.9-6.9-8.9-17.2-5.2-26.2S334.3 0 344 0zM168 512L24 512c-13.3 0-24-10.7-24-24L0 344c0-9.7 5.8-18.5 14.8-22.2s19.3-1.7 26.2 5.2l39 39 87-87c9.4-9.4 24.6-9.4 33.9 0l32 32c9.4 9.4 9.4 24.6 0 33.9l-87 87 39 39c6.9 6.9 8.9 17.2 5.2 26.2s-12.5 14.8-22.2 14.8z"], "usb": ["0 0 640 512", "M641.5 256c0 3.1-1.7 6.1-4.5 7.5L547.9 317c-1.4.8-2.8 1.4-4.5 1.4-1.4 0-3.1-.3-4.5-1.1-2.8-1.7-4.5-4.5-4.5-7.8v-35.6H295.7c25.3 39.6 40.5 106.9 69.6 106.9H392V354c0-5 3.9-8.9 8.9-8.9H490c5 0 8.9 3.9 8.9 8.9v89.1c0 5-3.9 8.9-8.9 8.9h-89.1c-5 0-8.9-3.9-8.9-8.9v-26.7h-26.7c-75.4 0-81.1-142.5-124.7-142.5H140.3c-8.1 30.6-35.9 53.5-69 53.5C32 327.3 0 295.3 0 256s32-71.3 71.3-71.3c33.1 0 61 22.8 69 53.5 39.1 0 43.9 9.5 74.6-60.4C255 88.7 273 95.7 323.8 95.7c7.5-20.9 27-35.6 50.4-35.6 29.5 0 53.5 23.9 53.5 53.5s-23.9 53.5-53.5 53.5c-23.4 0-42.9-14.8-50.4-35.6H294c-29.1 0-44.3 67.4-69.6 106.9h310.1v-35.6c0-3.3 1.7-6.1 4.5-7.8 2.8-1.7 6.4-1.4 8.9.3l89.1 53.5c2.8 1.1 4.5 4.1 4.5 7.2z"], "phone": ["0 0 384 512", "M16 64C16 28.7 44.7 0 80 0L304 0c35.3 0 64 28.7 64 64l0 384c0 35.3-28.7 64-64 64L80 512c-35.3 0-64-28.7-64-64L16 64zM224 448a32 32 0 1 0 -64 0 32 32 0 1 0 64 0zM304 64L80 64l0 320 224 0 0-320z"], "keyboard": ["0 0 576 512", "M64 64C28.7 64 0 92.7 0 128L0 384c0 35.3 28.7 64 64 64l448 0c35.3 0 64-28.7 64-64l0-256c0-35.3-28.7-64-64-64L64 64zm16 64l32 0c8.8 0 16 7.2 16 16l0 32c0 8.8-7.2 16-16 16l-32 0c-8.8 0-16-7.2-16-16l0-32c0-8.8 7.2-16 16-16zM64 240c0-8.8 7.2-16 16-16l32 0c8.8 0 16 7.2 16 16l0 32c0 8.8-7.2 16-16 16l-32 0c-8.8 0-16-7.2-16-16l0-32zm16 80l32 0c8.8 0 16 7.2 16 16l0 32c0 8.8-7.2 16-16 16l-32 0c-8.8 0-16-7.2-16-16l0-32c0-8.8 7.2-16 16-16zm80-176c0-8.8 7.2-16 16-16l32 0c8.8 0 16 7.2 16 16l0 32c0 8.8-7.2 16-16 16l-32 0c-8.8 0-16-7.2-16-16l0-32zm16 80l32 0c8.8 0 16 7.2 16 16l0 32c0 8.8-7.2 16-16 16l-32 0c-8.8 0-16-7.2-16-16l0-32c0-8.8 7.2-16 16-16zM160 336c0-8.8 7.2-16 16-16l224 0c8.8 0 16 7.2 16 16l0 32c0 8.8-7.2 16-16 16l-224 0c-8.8 0-16-7.2-16-16l0-32zM272 128l32 0c8.8 0 16 7.2 16 16l0 32c0 8.8-7.2 16-16 16l-32 0c-8.8 0-16-7.2-16-16l0-32c0-8.8 7.2-16 16-16zM256 240c0-8.8 7.2-16 16-16l32 0c8.8 0 16 7.2 16 16l0 32c0 8.8-7.2 16-16 16l-32 0c-8.8 0-16-7.2-16-16l0-32zM368 128l32 0c8.8 0 16 7.2 16 16l0 32c0 8.8-7.2 16-16 16l-32 0c-8.8 0-16-7.2-16-16l0-32c0-8.8 7.2-16 16-16zM352 240c0-8.8 7.2-16 16-16l32 0c8.8 0 16 7.2 16 16l0 32c0 8.8-7.2 16-16 16l-32 0c-8.8 0-16-7.2-16-16l0-32zM464 128l32 0c8.8 0 16 7.2 16 16l0 32c0 8.8-7.2 16-16 16l-32 0c-8.8 0-16-7.2-16-16l0-32c0-8.8 7.2-16 16-16zM448 240c0-8.8 7.2-16 16-16l32 0c8.8 0 16 7.2 16 16l0 32c0 8.8-7.2 16-16 16l-32 0c-8.8 0-16-7.2-16-16l0-32zm16 80l32 0c8.8 0 16 7.2 16 16l0 32c0 8.8-7.2 16-16 16l-32 0c-8.8 0-16-7.2-16-16l0-32c0-8.8 7.2-16 16-16z"], "audio": ["0 0 640 512", "M533.6 32.5C598.5 85.2 640 165.8 640 256s-41.5 170.7-106.4 223.5c-10.3 8.4-25.4 6.8-33.8-3.5s-6.8-25.4 3.5-33.8C557.5 398.2 592 331.2 592 256s-34.5-142.2-88.7-186.3c-10.3-8.4-11.8-23.5-3.5-33.8s23.5-11.8 33.8-3.5zM473.1 107c43.2 35.2 70.9 88.9 70.9 149s-27.7 113.8-70.9 149c-10.3 8.4-25.4 6.8-33.8-3.5s-6.8-25.4 3.5-33.8C475.3 341.3 496 301.1 496 256s-20.7-85.3-53.2-111.8c-10.3-8.4-11.8-23.5-3.5-33.8s23.5-11.8 33.8-3.5zm-60.5 74.5C434.1 199.1 448 225.9 448 256s-13.9 56.9-35.4 74.5c-10.3 8.4-25.4 6.8-33.8-3.5s-6.8-25.4 3.5-33.8C393.1 284.4 400 271 400 256s-6.9-28.4-17.7-37.3c-10.3-8.4-11.8-23.5-3.5-33.8s23.5-11.8 33.8-3.5zM301.1 34.8C312.6 40 320 51.4 320 64l0 384c0 12.6-7.4 24-18.9 29.2s-25 3.1-34.4-5.3L131.8 352 64 352c-35.3 0-64-28.7-64-64l0-64c0-35.3 28.7-64 64-64l67.8 0L266.7 40.1c9.4-8.4 22.9-10.4 34.4-5.3z"], "charger": ["0 0 448 512", "M349.4 44.6c5.9-13.7 1.5-29.7-10.6-38.5s-28.6-8-39.9 1.8l-256 224c-10 8.8-13.6 22.9-8.9 35.3S50.7 288 64 288l111.5 0L98.6 467.4c-5.9 13.7-1.5 29.7 10.6 38.5s28.6 8 39.9-1.8l256-224c10-8.8 13.6-22.9 8.9-35.3s-16.6-20.7-30-20.7l-111.5 0L349.4 44.6z"], "headphones": ["0 0 512 512", "M256 80C149.9 80 62.4 159.4 49.6 262c9.4-3.8 19.6-6 30.4-6c26.5 0 48 21.5 48 48l0 128c0 26.5-21.5 48-48 48c-44.2 0-80-35.8-80-80l0-16 0-48 0-48C0 146.6 114.6 32 256 32s256 114.6 256 256l0 48 0 48 0 16c0 44.2-35.8 80-80 80c-26.5 0-48-21.5-48-48l0-128c0-26.5 21.5-48 48-48c10.8 0 21 2.1 30.4 6C449.6 159.4 362.1 80 256 80z"], "display": ["0 0 576 512", "M64 0C28.7 0 0 28.7 0 64L0 352c0 35.3 28.7 64 64 64l176 0-10.7 32L160 448c-17.7 0-32 14.3-32 32s14.3 32 32 32l256 0c17.7 0 32-14.3 32-32s-14.3-32-32-32l-69.3 0L336 416l176 0c35.3 0 64-28.7 64-64l0-288c0-35.3-28.7-64-64-64L64 0zM512 64l0 288L64 352 64 64l448 0z"], "sd": ["0 0 384 512", "M320 0L141.3 0C124.3 0 108 6.7 96 18.7L18.7 96C6.7 108 0 124.3 0 141.3L0 448c0 35.3 28.7 64 64 64l256 0c35.3 0 64-28.7 64-64l0-384c0-35.3-28.7-64-64-64zM160 88l0 48c0 13.3-10.7 24-24 24s-24-10.7-24-24l0-48c0-13.3 10.7-24 24-24s24 10.7 24 24zm80 0l0 48c0 13.3-10.7 24-24 24s-24-10.7-24-24l0-48c0-13.3 10.7-24 24-24s24 10.7 24 24zm80 0l0 48c0 13.3-10.7 24-24 24s-24-10.7-24-24l0-48c0-13.3 10.7-24 24-24s24 10.7 24 24z"], "sliders": ["0 0 512 512", "M0 416c0 17.7 14.3 32 32 32l54.7 0c12.3 28.3 40.5 48 73.3 48s61-19.7 73.3-48L480 448c17.7 0 32-14.3 32-32s-14.3-32-32-32l-246.7 0c-12.3-28.3-40.5-48-73.3-48s-61 19.7-73.3 48L32 384c-17.7 0-32 14.3-32 32zm128 0a32 32 0 1 1 64 0 32 32 0 1 1 -64 0zM320 256a32 32 0 1 1 64 0 32 32 0 1 1 -64 0zm32-80c-32.8 0-61 19.7-73.3 48L32 224c-17.7 0-32 14.3-32 32s14.3 32 32 32l246.7 0c12.3 28.3 40.5 48 73.3 48s61-19.7 73.3-48l54.7 0c17.7 0 32-14.3 32-32s-14.3-32-32-32l-54.7 0c-12.3-28.3-40.5-48-73.3-48zM192 128a32 32 0 1 1 0-64 32 32 0 1 1 0 64zm73.3-64C253 35.7 224.8 16 192 16s-61 19.7-73.3 48L32 64C14.3 64 0 78.3 0 96s14.3 32 32 32l86.7 0c12.3 28.3 40.5 48 73.3 48s61-19.7 73.3-48L480 128c17.7 0 32-14.3 32-32s-14.3-32-32-32L265.3 64z"], "lock": ["0 0 448 512", "M144 144l0 48 160 0 0-48c0-44.2-35.8-80-80-80s-80 35.8-80 80zM80 192l0-48C80 64.5 144.5 0 224 0s144 64.5 144 144l0 48 16 0c35.3 0 64 28.7 64 64l0 192c0 35.3-28.7 64-64 64L64 512c-35.3 0-64-28.7-64-64L0 256c0-35.3 28.7-64 64-64l16 0z"], "secure": ["0 0 640 512", "M224 256A128 128 0 1 0 224 0a128 128 0 1 0 0 256zm-45.7 48C79.8 304 0 383.8 0 482.3C0 498.7 13.3 512 29.7 512l362.8 0c-5.4-9.4-8.6-20.3-8.6-32l0-128c0-2.1 .1-4.2 .3-6.3c-31-26-71-41.7-114.6-41.7l-91.4 0zM528 240c17.7 0 32 14.3 32 32l0 48-64 0 0-48c0-17.7 14.3-32 32-32zm-80 32l0 48c-17.7 0-32 14.3-32 32l0 128c0 17.7 14.3 32 32 32l160 0c17.7 0 32-14.3 32-32l0-128c0-17.7-14.3-32-32-32l0-48c0-44.2-35.8-80-80-80s-80 35.8-80 80z"], "mute": ["0 0 576 512", "M301.1 34.8C312.6 40 320 51.4 320 64l0 384c0 12.6-7.4 24-18.9 29.2s-25 3.1-34.4-5.3L131.8 352 64 352c-35.3 0-64-28.7-64-64l0-64c0-35.3 28.7-64 64-64l67.8 0L266.7 40.1c9.4-8.4 22.9-10.4 34.4-5.3zM425 167l55 55 55-55c9.4-9.4 24.6-9.4 33.9 0s9.4 24.6 0 33.9l-55 55 55 55c9.4 9.4 9.4 24.6 0 33.9s-24.6 9.4-33.9 0l-55-55-55 55c-9.4 9.4-24.6 9.4-33.9 0s-9.4-24.6 0-33.9l55-55-55-55c-9.4-9.4-9.4-24.6 0-33.9s24.6-9.4 33.9 0z"], "plug": ["0 0 384 512", "M96 0C78.3 0 64 14.3 64 32l0 96 64 0 0-96c0-17.7-14.3-32-32-32zM288 0c-17.7 0-32 14.3-32 32l0 96 64 0 0-96c0-17.7-14.3-32-32-32zM32 160c-17.7 0-32 14.3-32 32s14.3 32 32 32l0 32c0 77.4 55 142 128 156.8l0 67.2c0 17.7 14.3 32 32 32s32-14.3 32-32l0-67.2C297 398 352 333.4 352 256l0-32c17.7 0 32-14.3 32-32s-14.3-32-32-32L32 160z"], "restart": ["0 0 512 512", "M463.5 224l8.5 0c13.3 0 24-10.7 24-24l0-128c0-9.7-5.8-18.5-14.8-22.2s-19.3-1.7-26.2 5.2L413.4 96.6c-87.6-86.5-228.7-86.2-315.8 1c-87.5 87.5-87.5 229.3 0 316.8s229.3 87.5 316.8 0c12.5-12.5 12.5-32.8 0-45.3s-32.8-12.5-45.3 0c-62.5 62.5-163.8 62.5-226.3 0s-62.5-163.8 0-226.3c62.2-62.2 162.7-62.5 225.3-1L327 183c-6.9 6.9-8.9 17.2-5.2 26.2s12.5 14.8 22.2 14.8l119.5 0z"], "privacy": ["0 0 512 512", "M256 0c4.6 0 9.2 1 13.4 2.9L457.7 82.8c22 9.3 38.4 31 38.3 57.2c-.5 99.2-41.3 280.7-213.6 363.2c-16.7 8-36.1 8-52.8 0C57.3 420.7 16.5 239.2 16 140c-.1-26.2 16.3-47.9 38.3-57.2L242.7 2.9C246.8 1 251.4 0 256 0zm0 66.8l0 378.1C394 378 431.1 230.1 432 141.4L256 66.8s0 0 0 0z"], "plugged": ["0 0 576 512", "M96 0C78.3 0 64 14.3 64 32l0 96 64 0 0-96c0-17.7-14.3-32-32-32zM288 0c-17.7 0-32 14.3-32 32l0 96 64 0 0-96c0-17.7-14.3-32-32-32zM32 160c-17.7 0-32 14.3-32 32s14.3 32 32 32l0 32c0 77.4 55 142 128 156.8l0 67.2c0 17.7 14.3 32 32 32s32-14.3 32-32l0-67.2c12.3-2.5 24.1-6.4 35.1-11.5c-2.1-10.8-3.1-21.9-3.1-33.3c0-80.3 53.8-148 127.3-169.2c.5-2.2 .7-4.5 .7-6.8c0-17.7-14.3-32-32-32L32 160zM576 368a144 144 0 1 0 -288 0 144 144 0 1 0 288 0zm-76.7-43.3c6.2 6.2 6.2 16.4 0 22.6l-72 72c-6.2 6.2-16.4 6.2-22.6 0l-40-40c-6.2-6.2-6.2-16.4 0-22.6s16.4-6.2 22.6 0L416 385.4l60.7-60.7c6.2-6.2 16.4-6.2 22.6 0z"], "unplugged": ["0 0 576 512", "M96 0C78.3 0 64 14.3 64 32l0 96 64 0 0-96c0-17.7-14.3-32-32-32zM288 0c-17.7 0-32 14.3-32 32l0 96 64 0 0-96c0-17.7-14.3-32-32-32zM32 160c-17.7 0-32 14.3-32 32s14.3 32 32 32l0 32c0 77.4 55 142 128 156.8l0 67.2c0 17.7 14.3 32 32 32s32-14.3 32-32l0-67.2c12.3-2.5 24.1-6.4 35.1-11.5c-2.1-10.8-3.1-21.9-3.1-33.3c0-80.3 53.8-148 127.3-169.2c.5-2.2 .7-4.5 .7-6.8c0-17.7-14.3-32-32-32L32 160zM432 512a144 144 0 1 0 0-288 144 144 0 1 0 0 288zm59.3-180.7L454.6 368l36.7 36.7c6.2 6.2 6.2 16.4 0 22.6s-16.4 6.2-22.6 0L432 390.6l-36.7 36.7c-6.2 6.2-16.4 6.2-22.6 0s-6.2-16.4 0-22.6L409.4 368l-36.7-36.7c-6.2-6.2-6.2-16.4 0-22.6s16.4-6.2 22.6 0L432 345.4l36.7-36.7c6.2-6.2 16.4-6.2 22.6 0s6.2 16.4 0 22.6z"], "out": ["0 0 384 512", "M214.6 41.4c-12.5-12.5-32.8-12.5-45.3 0l-160 160c-12.5 12.5-12.5 32.8 0 45.3s32.8 12.5 45.3 0L160 141.2 160 448c0 17.7 14.3 32 32 32s32-14.3 32-32l0-306.7L329.4 246.6c12.5 12.5 32.8 12.5 45.3 0s12.5-32.8 0-45.3l-160-160z"]};
const faSvg = (name) => `<svg class="fa" viewBox="${FA[name][0]}" aria-hidden="true" focusable="false"><path d="${FA[name][1]}"/></svg>`;
function fa(name) {
  const t = document.createElement("template");
  t.innerHTML = faSvg(name);
  return t.content.firstChild;
}
const FX_FA = {
  "mouse:left": "mouse", "mouse:right": "mouse", "mouse:middle": "mouse", "mouse:up": "mouse",
  scroll: "scroll", move: "move", tap: "tap", tap2: "tap2", swipe: "swipe", pinch: "pinch",
  usb_storage: "usb", phone: "phone", input: "keyboard", audio: "audio", usb_other: "usb",
  charger: "charger", headphones: "headphones", display: "display", sd_card: "sd",
};
function fxIcon(id) {
  const dev = id.startsWith("plug:") ? id.split(":")[1] : null;
  const btn = id.startsWith("mouse:") && id !== "mouse:up" ? `<span class="btn-dot ${id.slice(6)}"></span>` : "";
  if (id === "scroll" || id === "mouse:up") return faSvg("mouse") + `<span class="fx-badge">${faSvg(id === "scroll" ? "scroll" : "out")}</span>`;
  return faSvg(FX_FA[dev || id] || "mouse") + btn;
}

function fxToggle(id, label, err) {
  const on = !S.settings.off.includes(id);
  return h("label", { class: "fx-toggle", title: on ? "On" : "Off" },
    h("input", { type: "checkbox", checked: on, disabled: !S.pro, "aria-label": `${label} sound on`,
      onchange: (e) => quiet(call("set_event_on", { ids: [id], on: e.target.checked }, err)) }),
    h("span", { class: "fx-sw", "aria-hidden": "true" }));
}

function fxChange(id, label, err) {
  const lock = !S.pro;
  const sel = soundSelect(currentSounds()[id], (v) => v !== "__file" && quiet(call("set_sound", { ids: [id], sound: v ? { builtin: v } : null }, err)), `Sound for ${label}`);
  sel.disabled = lock;
  return h("details", { class: "fx-change" }, h("summary", { title: "Change sound", "aria-label": `Change sound for ${label}` }, fa("sliders")), sel,
    h("button", { text: "Choose file…", disabled: lock, onclick: () => quiet(call("import_sound", { ids: [id] }, err)) }));
}

function hit(el, id, err) {
  el.classList.remove("hit"); void el.offsetWidth; el.classList.add("hit");
  quiet(call("preview", { event: id }, err));
}

function fxTile(id, label) {
  const err = h("p", { class: "error", role: "alert" });
  const ico = h("span", { class: "fx-ico", "aria-hidden": "true" });
  ico.innerHTML = fxIcon(id);
  const tile = h("div", { class: "fxtile" + (S.pro ? "" : " locked"), "data-custom": currentSounds()[id] ? "1" : null },
    fxToggle(id, label, err),
    h("button", { class: "fx-preview", type: "button", "aria-label": `Preview ${label}`, onclick: () => hit(tile, id, err) },
      ico, h("span", { class: "fx-label", text: label })),
    fxChange(id, label, err), err);
  return tile;
}

function deviceTile(cat, label) {
  const ico = h("span", { class: "fx-ico", "aria-hidden": "true" });
  ico.innerHTML = fxIcon(`plug:${cat}:in`);
  const row = (dir, word, icon) => {
    const id = `plug:${cat}:${dir}`;
    const err = h("p", { class: "error", role: "alert" });
    const r = h("div", { class: "dev-row " + dir, "data-custom": currentSounds()[id] ? "1" : null },
      h("button", { class: "dev-preview", type: "button", "aria-label": `Preview ${label} ${word.toLowerCase()}`, onclick: () => hit(r, id, err) },
        fa(icon), h("span", { text: word })),
      fxToggle(id, `${label} ${word.toLowerCase()}`, err),
      fxChange(id, `${label} ${word.toLowerCase()}`, err), err);
    return r;
  };
  return h("div", { class: "fxtile devtile" + (S.pro ? "" : " locked") },
    h("div", { class: "dev-head" }, ico, h("span", { class: "fx-label", text: label })),
    row("in", "Plugged in", "plugged"),
    row("out", "Unplugged", "unplugged"));
}

function renderMouse() {
  const panel = $("panel-mouse");
  panel.classList.toggle("locked", !S.pro);
  $("mouse-upsell").replaceChildren(...(S.pro ? [] : [h("div", { class: "upsell" },
    h("p", { title: "Mouse, trackpad and plug-in sounds come with Clacket Pro. You can preview any of them now." }, fa("lock"), h("strong", { text: "Pro" }), h("span", { class: "vh", text: ": mouse, trackpad and plug-in sounds. Preview any of them now." })),
    h("button", { class: "primary", text: "Upgrade – $5", onclick: openUpgrade }))]));
  for (const k of ["scroll_sensitivity", "move_volume"]) { $(k).value = S.settings[k]; $(k).disabled = !S.pro; }
  $("haptic").checked = S.settings.haptic;
  $("haptic").disabled = !S.pro;
  $("haptic-row").hidden = !S.haptic_supported;
  let mouse = Object.keys(FX_FEEL).filter((id) => S.fx_events.includes(id));
  if (S.platform !== "macos") mouse = mouse.filter((id) => !["tap", "tap2", "swipe", "pinch"].includes(id));
  $("mouse-rows").replaceChildren(...mouse.map((id) => fxTile(id, FX_FEEL[id])));
  $("device-rows").replaceChildren(...Object.entries(DEVICE_LABELS).map(([cat, label]) => deviceTile(cat, label)));
  $("last-event-row").hidden = !S.last_event;
  if (S.last_event) $("last-event").textContent = S.last_event;
}

// ----- sound & options -----
// How each switch looks and feels (display copy and drawing colors only)
const SWITCH_LOOK = {
  alpaca:    { stem: "#d99ac4", top: "#c9b9d6", feel: "Smooth and muted" },
  blackink:  { stem: "#1f2023", top: "#6b6f78", feel: "Deep, heavy thock" },
  redink:    { stem: "#d7383b", top: "#7a7f88", feel: "Light and smooth" },
  cream:     { stem: "#efe0c2", top: "#efe0c2", feel: "Buttery, rounded" },
  mxblack:   { stem: "#1d1d1f", top: "#2e2f33", feel: "Classic heavy linear" },
  holypanda: { stem: "#f39a6b", top: "#e9e6df", feel: "Big bump, loud thock" },
  mxbrown:   { stem: "#7a4a2a", top: "#2e2f33", feel: "Gentle bump, quiet" },
  turquoise: { stem: "#2bb3a8", top: "#d6ece9", feel: "Snappy bump" },
  topre:     { kind: "dome", stem: "#9a9ca3", top: "#3b3c41", feel: "Cushioned dome" },
  mxblue:    { stem: "#2f6fd6", top: "#2e2f33", feel: "The classic click" },
  boxnavy:   { stem: "#1f2c5c", top: "#2e2f33", feel: "Thick, loud click" },
  bluealps:  { kind: "alps", stem: "#4a86e8", top: "#e8e4da", feel: "Sharp vintage click" },
  buckling:  { kind: "spring", stem: "#b8bcc4", top: "#3b3c41", feel: "Springy IBM clang" },
};
const NS = "http://www.w3.org/2000/svg";
const svg = (tag, attrs) => { const el = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v); return el; };

/** A small front view of the switch: housing plus the moving part in its real color. */
function switchArt(id) {
  const L = SWITCH_LOOK[id] ?? { stem: "#999", top: "#555" };
  const s = svg("svg", { viewBox: "0 0 64 64", "aria-hidden": "true" });
  const stem = svg("g", { class: "stem" });
  if (L.kind === "dome") {
    // rubber dome sits above the housing; it squashes down when pressed
    stem.append(svg("path", { d: "M17 28 C17 9, 47 9, 47 28 Z", fill: L.stem }), svg("rect", { x: 28, y: 6, width: 8, height: 8, rx: 2, fill: L.stem }));
  } else if (L.kind === "spring") {
    stem.append(svg("path", { d: "M32 10 l-9 4 l18 4 l-18 4 l18 4 l-18 4 l18 4 l-9 4", fill: "none", stroke: L.stem, "stroke-width": "3", "stroke-linejoin": "round", "stroke-linecap": "round" }));
  } else if (L.kind === "alps") {
    stem.append(svg("rect", { x: 24, y: 10, width: 16, height: 18, rx: 2, fill: L.stem }));
  } else {
    stem.append(svg("rect", { x: 27, y: 8, width: 10, height: 20, rx: 2, fill: L.stem }), svg("rect", { x: 22, y: 12, width: 20, height: 6, rx: 2, fill: L.stem }));
  }
  s.append(
    stem,
    svg("path", { d: "M12 26 H52 L56 42 H8 Z", fill: L.top, stroke: "rgb(0 0 0 / .25)", "stroke-width": "1" }),
    svg("rect", { x: 8, y: 42, width: 48, height: 12, rx: 2, fill: "#2a2b30" }),
    svg("rect", { x: 22, y: 54, width: 3, height: 6, fill: "#c9a227" }), svg("rect", { x: 39, y: 54, width: 3, height: 6, fill: "#c9a227" }),
  );
  return s;
}

function pressCard(card) {
  card.classList.add("pressing");
  setTimeout(() => card.classList.remove("pressing"), 120);
}

function renderSound() {
  const base = baseSwitch();
  const groups = {};
  for (const sw of S.switches) (groups[sw.group] ??= []).push(sw);
  $("switches").replaceChildren(...Object.entries(groups).flatMap(([g, list]) => [
    h("p", { class: "group-name", text: g }),
    h("div", { class: "cards" }, list.map((sw) => {
      const card = h("button", {
        class: "card" + (sw.locked ? " locked" : ""), role: "radio", "aria-checked": sw.id === base ? "true" : "false",
        "aria-label": `${sw.label}, ${g.toLowerCase()}, ${SWITCH_LOOK[sw.id]?.feel ?? ""}${sw.locked ? ", Pro" : ""}`,
        tabindex: sw.id === base ? "0" : "-1",
        onclick: () => {
          pressCard(card);
          // always let them hear it; a locked switch then opens the upgrade sheet
          if (sw.locked) quiet(call("set_switch", { id: sw.id }));
          else quiet(call("preview", { sound: { builtin: `${sw.id}/press/GENERIC_R0` } }).then(() => sw.id !== base && quiet(call("set_switch", { id: sw.id }))));
        },
      }, switchArt(sw.id),
        h("span", { class: "name" }, sw.label, sw.locked ? h("span", { class: "tag", text: "Pro" }) : null),
        h("span", { class: "feel", text: SWITCH_LOOK[sw.id]?.feel ?? g }));
      return card;
    })),
  ]));
  $("volume").value = S.settings.volume;
  $("volume-out").textContent = `${Math.round(S.settings.volume * 100)}%`;
  const picked = S.settings.output_device;
  const outs = [...new Set([...(S.outputs || []), ...(picked ? [picked] : [])])];
  $("output-select").replaceChildren(
    h("option", { value: "", text: `System default${!picked && S.playing_on ? ` (${S.playing_on})` : ""}` }),
    ...outs.map((n) => h("option", { value: n, text: S.outputs?.includes(n) ? n : `${n} (not connected)` })));
  $("output-select").value = picked || "";
  $("clean-wait").hidden = !S.cleaning_wait;
  $("clean-wait").textContent = S.platform === "macos" && S.protection_override
    ? "Turn Clacket on under System & App Protection Override in System Settings. The clean starts as soon as you do."
    : "Turn Clacket on under Accessibility in System Settings. The clean starts as soon as you do.";
  $("keyup_sound").checked = S.settings.keyup_sound;
  $("launch_at_login").checked = S.settings.launch_at_login;
  $("shortcut").textContent = S.platform === "macos" ? "⌥ ⌘ K" : "Ctrl + Alt + K";
  $("license").replaceChildren(...(S.pro
    ? [h("p", { text: `Pro · Licensed to ${S.licensed_to}` }),
       h("button", { id: "deactivate", text: "Deactivate", title: "Frees this key so you can use it on another computer.", "aria-label": "Deactivate this device, freeing the key for another computer", onclick: deactivateClick })]
    : [h("p", { class: "hint", text: "Free: 4 switches and the basics." }), h("button", { class: "primary", text: "Upgrade – $5", onclick: openUpgrade })]));
}

// arrow keys move between switch cards (radio group pattern)
$("switches").addEventListener("keydown", (e) => {
  const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
  if (!d) return;
  e.preventDefault();
  const cards = [...document.querySelectorAll(".card")];
  const i = cards.indexOf(document.activeElement);
  const next = cards[(i + d + cards.length) % cards.length];
  cards.forEach((c) => (c.tabIndex = c === next ? 0 : -1));
  next.focus();
});

// "Try it": the switch plays through the global listener; here the typed keys appear as caps
$("try").addEventListener("keydown", (e) => {
  if (e.key.length !== 1) return;
  const caps = $("caps");
  caps.querySelector(".placeholder")?.remove();
  const cap = h("span", { class: "cap", text: e.key.toUpperCase() });
  caps.append(cap);
  while (caps.children.length > 7) caps.firstChild.remove();
  for (const c of document.querySelectorAll(".card[aria-checked='true']")) pressCard(c);
});
$("volume").addEventListener("input", (e) => { $("volume-out").textContent = `${Math.round(e.target.value * 100)}%`; });

// ---------- controls ----------
const opt = (key, value) => quiet(call("set_option", { key, value }));
$("pause-add").addEventListener("submit", (e) => {
  e.preventDefault();
  const name = $("pause-name").value.trim();
  if (!name || S.settings.pause_apps.some((a) => a.toLowerCase() === name.toLowerCase())) return;
  $("pause-name").value = "";
  opt("pause_apps", [...S.settings.pause_apps, name]);
});
$("enabled").addEventListener("change", (e) => opt("enabled", e.target.checked));
$("keyup_sound").addEventListener("change", (e) => opt("keyup_sound", e.target.checked));
$("launch_at_login").addEventListener("change", (e) => opt("launch_at_login", e.target.checked));
$("haptic").addEventListener("change", (e) => opt("haptic", e.target.checked));
$("output-select").addEventListener("change", (e) => opt("output_device", e.target.value || null).then(() => setTimeout(() => quiet(invoke("preview", { sound: { builtin: `${baseSwitch()}/press/GENERIC_R0` } })), 500)));
document.querySelectorAll(".clean-key").forEach((b) => b.addEventListener("click", () => quiet(call("begin_cleaning", { mode: b.dataset.mode }))));
$("volume").addEventListener("change", (e) => opt("volume", +e.target.value).then(() => quiet(invoke("preview", { sound: { builtin: `${baseSwitch()}/press/GENERIC_R0` } }))));
for (const k of ["scroll_sensitivity", "move_volume"]) $(k).addEventListener("change", (e) => opt(k, +e.target.value));
$("preset").addEventListener("change", (e) => quiet(call("preset", { action: "activate", name: e.target.value }).catch(() => refresh())));
$("layout-change").addEventListener("click", () => { $("layout-select").hidden = false; $("layout-select").focus(); });
$("layout-select").addEventListener("change", (e) => { opt("layout_override", e.target.value || null); $("layout-select").hidden = true; });

// tabs (arrow keys move between them)
const tabs = [...document.querySelectorAll('[role="tab"]')];
function showTab(t) {
  for (const x of tabs) {
    const on = x === t;
    x.setAttribute("aria-selected", on);
    x.tabIndex = on ? 0 : -1;
    $(x.getAttribute("aria-controls")).hidden = !on;
  }
  t.focus();
}
tabs.forEach((t, i) => {
  t.addEventListener("click", () => showTab(t));
  t.addEventListener("keydown", (e) => {
    const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (d) showTab(tabs[(i + d + tabs.length) % tabs.length]);
  });
});

// preset name dialog
function ask(title, value, action) {
  $("ask-title").textContent = title;
  $("ask-input").value = value;
  $("ask-error").textContent = "";
  const d = $("ask");
  d.onclose = null;
  $("ask-ok").onclick = async (e) => {
    e.preventDefault();
    try { await action($("ask-input").value); d.close(); } catch (err) { $("ask-error").textContent = err; }
  };
  d.showModal();
  $("ask-input").select();
}
$("preset-save").addEventListener("click", () => ask("Save as new preset", "", (name) => invoke("preset", { action: "save_as", name })));
$("preset-rename").addEventListener("click", () => ask("Rename preset", S.settings.active_preset, (to) => invoke("preset", { action: "rename", name: S.settings.active_preset, newName: to })));
$("preset-delete").addEventListener("click", () => quiet(call("preset", { action: "delete", name: S.settings.active_preset })));

// Activation runs on the server (one device per key), so the app shows progress and waits for the
// `license-result` event rather than a direct return. Messages the UI shows for each outcome:
const LICENSE_MSG = {
  in_use: "This key is already active on another device. Open Clacket there and click “Deactivate,” then try again.",
  offline: "Clacket couldn’t reach the license server. Connect to the internet and try again.",
  invalid: "This key isn’t valid. Copy the whole key, starting with CLACKET-.",
  revoked: "This key was refunded, so it can’t turn on Pro.",
};

function setActivating(on) {
  const b = $("activate");
  b.disabled = on;
  b.textContent = on ? "Activating…" : "Activate key";
  if (on) $("key-error").textContent = "";
}

function deactivateClick() {
  const b = $("deactivate");
  if (b) { b.disabled = true; b.textContent = "Deactivating…"; }
  quiet(invoke("remove_license"));
}

// upgrade dialog
function openUpgrade() { $("key-error").textContent = ""; if (!$("upgrade").open) $("upgrade").showModal(); }
$("buy").addEventListener("click", () => quiet(invoke("open_link", { which: "buy" })));
$("recover").addEventListener("click", () => quiet(invoke("open_link", { which: "recover" })));
$("activate").addEventListener("click", () => {
  const key = $("key-input").value.trim();
  if (!key) { $("key-error").textContent = "Paste your key, or drop your clacket.license file here."; return; }
  setActivating(true);
  quiet(invoke("activate_license", { key })); // result arrives as a license-result event
});
const ta = $("key-input");
ta.addEventListener("dragover", (e) => { e.preventDefault(); ta.classList.add("drop"); });
ta.addEventListener("dragleave", () => ta.classList.remove("drop"));
ta.addEventListener("drop", async (e) => {
  e.preventDefault();
  ta.classList.remove("drop");
  const f = e.dataTransfer.files[0];
  if (f && f.size < 4096) ta.value = (await f.text()).trim();
});

// ---------- live events ----------
listen("state-changed", refresh);
listen("show-upgrade", openUpgrade);
// A clacket://activate deep link opens the sheet with the key filled in; the user clicks Activate.
// It never activates on its own, so a web page that fires the link can't rebind the license.
listen("deep-link-key", (e) => { openUpgrade(); $("key-input").value = String(e.payload || "").trim(); $("key-error").textContent = ""; });
listen("license-result", (e) => {
  const r = e.payload;
  if (r.action === "deactivate") {
    banner(r.ok
      ? "Pro is off on this device. Your key is free to use on another computer."
      : "Clacket couldn’t reach the license server, so Pro is still on here. Moving a license has to happen online — connect to the internet and try again.", null);
    refresh(); // restore the Deactivate button
    return;
  }
  setActivating(false);
  if (r.ok) { $("upgrade").close(); $("key-input").value = ""; banner(`Clacket Pro is on. Licensed to ${r.name}. Thanks!`, null); }
  else { openUpgrade(); $("key-error").textContent = LICENSE_MSG[r.error] || "Activation didn’t work. Try again."; }
});
listen("device-event", (e) => { $("last-event").textContent = e.payload; });
listen("import-error", (e) => { const m = Array.isArray(e.payload) ? e.payload[1] : String(e.payload); banner(m, null); });
// a key-up can go missing (macOS Secure Input hides it), so a lit key also clears itself
const unlight = {};
listen("key-event", (e) => {
  const { code, down } = e.payload;
  if (down) { const st = $("status"); st.classList.remove("pulse"); void st.offsetWidth; st.classList.add("pulse"); }
  for (const k of document.querySelectorAll(`.key[data-code="${code}"]`)) k.classList.toggle("down", down);
  clearTimeout(unlight[code]);
  if (down) unlight[code] = setTimeout(() => document.querySelectorAll(`.key[data-code="${code}"]`).forEach((k) => k.classList.remove("down")), 1500);
});

// macOS: window buttons appear only while the pointer is near the top edge
let controlsShown = false;
function controls(show) {
  if (show === controlsShown) return;
  controlsShown = show;
  quiet(invoke("window_controls", { visible: show }));
}
document.addEventListener("mousemove", (e) => controls(e.clientY < 36));
document.documentElement.addEventListener("mouseleave", () => controls(false));
window.addEventListener("blur", () => controls(false));
window.addEventListener("focus", () => { if (S) refresh(); });

refresh();
