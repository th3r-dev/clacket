// Counts down Cleaning mode (m:ss), or counts Space presses (n / 10) in Space mode; Clacket
// closes this window when the lock ends. Clacket sets window.CLEANING_MODE before this runs:
// { secs } for a timed lock, { spaces } for Space mode.
// "Hold to finish" needs a full second's press, so a cloth brushing the trackpad can't end it.
const { invoke } = window.__TAURI__.core;
const mode = window.CLEANING_MODE || { secs: 60 };
const caps = document.getElementById("caps");
const leftText = document.getElementById("left-text");
const mmss = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
// each digit is a keycap that presses down when it changes; ":" and "/ 10" stay plain text
const show = (text) => {
  leftText.textContent = text;
  const [count, total] = text.split("/");
  const chars = [...count, ...(total ? [`/${total}`] : [])];
  const old = [...caps.children];
  if (old.length !== chars.length) {
    caps.replaceChildren(...chars.map((c) => {
      const el = document.createElement("span");
      el.className = /^\d$/.test(c) ? "cap" : "sep";
      el.textContent = c;
      return el;
    }));
    return;
  }
  chars.forEach((c, i) => {
    const el = old[i];
    if (el.textContent === c) return;
    el.textContent = c;
    el.classList.remove("hit");
    void el.offsetWidth;
    el.classList.add("hit");
  });
};
if (mode.spaces) {
  show(`0/${mode.spaces}`);
  document.getElementById("what").textContent = `Press Space ${mode.spaces} times in a row to finish.`;
  document.getElementById("hint").textContent = "Or hold both Shifts for 2 s. Ends on its own after 10 min.";
} else {
  show(mmss(mode.secs));
}
window.__TAURI__.event.listen("cleaning-tick", (e) => {
  show(mode.spaces ? `${e.payload.spaces}/${mode.spaces}` : e.payload.status);
});
const btn = document.getElementById("finish");
let timer = null;
const cancel = () => { clearTimeout(timer); timer = null; btn.classList.remove("holding"); };
btn.addEventListener("pointerdown", (e) => {
  btn.setPointerCapture(e.pointerId);
  btn.classList.add("holding");
  timer = setTimeout(() => invoke("stop_cleaning"), 1000);
});
btn.addEventListener("pointerup", cancel);
btn.addEventListener("pointercancel", cancel);
btn.addEventListener("lostpointercapture", cancel);
