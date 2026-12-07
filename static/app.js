/* Frontend controller for UGV Rover Studio — Echo UI Tactile Edition */

(function () {
  let workspace = null;
  let currentCalib = {
    uart_port: "/dev/ttyTHS1",
    main_type: 2,
    module_type: 0,
    l_rate: 1.0,
    r_rate: 1.0,
    default_speed: 0.35,
    turn_speed: 0.3,
    turn_sec_per_90: 1.1,
  };
  let lastStatus = null;
  let camEnabled = false;
  let kbdDriveEnabled = false;
  let soundEnabled = true;
  let lightMode = localStorage.getItem("ugv_echo_theme") === "light";
  let activeDriveKey = null;
  let driveTimer = null;
  let audioCtx = null;

  // --- Echo UI Procedural Tactile Click Sound (100% offline Web Audio API) ---
  function playClick(kind = "neutral") {
    if (!soundEnabled) return;
    try {
      if (!audioCtx) {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (!Ctx) return;
        audioCtx = new Ctx();
      }
      if (audioCtx.state === "suspended") audioCtx.resume();
      const now = audioCtx.currentTime;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = kind === "stop" ? "triangle" : "sine";
      const f0 = kind === "primary" ? 560 : kind === "stop" ? 260 : 420;
      const f1 = kind === "primary" ? 190 : kind === "stop" ? 95 : 140;
      osc.frequency.setValueAtTime(f0, now);
      osc.frequency.exponentialRampToValueAtTime(f1, now + 0.032);
      gain.gain.setValueAtTime(0.06, now);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.036);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(now);
      osc.stop(now + 0.04);
    } catch {
      // AudioContext unavailable or blocked
    }
  }

  // --- Echo UI Blockly Themes (Dark & Porcelain Light) ---
  const echoDarkTheme = Blockly.Theme.defineTheme("echoDark", {
    base: Blockly.Themes.Zelos,
    componentStyles: {
      workspaceBackgroundColour: "#060813",
      toolboxBackgroundColour: "#1f2330",
      toolboxForegroundColour: "#e9f0fa",
      flyoutBackgroundColour: "#131725",
      flyoutForegroundColour: "#e9f0fa",
      flyoutOpacity: 0.98,
      scrollbarColour: "#4c5163",
      insertionMarkerColour: "#3d8ef0",
      insertionMarkerOpacity: 0.45,
      cursorColour: "#94c3ff",
    },
  });

  const echoLightTheme = Blockly.Theme.defineTheme("echoLight", {
    base: Blockly.Themes.Zelos,
    componentStyles: {
      workspaceBackgroundColour: "#e4eaf1",
      toolboxBackgroundColour: "#ebf1f8",
      toolboxForegroundColour: "#131e2b",
      flyoutBackgroundColour: "#e1e7ee",
      flyoutForegroundColour: "#131e2b",
      flyoutOpacity: 0.98,
      scrollbarColour: "#b7bdc4",
      insertionMarkerColour: "#3d8ef0",
      insertionMarkerOpacity: 0.45,
      cursorColour: "#15549b",
    },
  });

  const DEFAULT_WORKSPACE = {
    blocks: {
      languageVersion: 0,
      blocks: [
        {
          type: "ugv_oled_text",
          x: 36,
          y: 34,
          fields: { LINE: "0", TEXT: "UGV Echo Run!" },
          next: {
            block: {
              type: "ugv_cam_center",
              next: {
                block: {
                  type: "ugv_led",
                  fields: { IO5: 255, IO4: 0 },
                  next: {
                    block: {
                      type: "ugv_repeat",
                      fields: { COUNT: 4 },
                      inputs: {
                        DO: {
                          block: {
                            type: "ugv_move_straight",
                            fields: { DIR: "forward", DIST: 0.6, SPEED: 0.35 },
                            next: {
                              block: {
                                type: "ugv_wait",
                                fields: { SEC: 0.4 },
                                next: {
                                  block: {
                                    type: "ugv_turn",
                                    fields: { DIR: "right", ANGLE: 90 },
                                  },
                                },
                              },
                            },
                          },
                        },
                      },
                      next: {
                        block: {
                          type: "ugv_led",
                          fields: { IO5: 0, IO4: 0 },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      ],
    },
  };

  function applyTheme(isLight) {
    lightMode = !!isLight;
    document.documentElement.setAttribute("data-theme", lightMode ? "light" : "dark");
    localStorage.setItem("ugv_echo_theme", lightMode ? "light" : "dark");

    const themeBtn = document.getElementById("themeBtn");
    const themeLed = document.getElementById("themeLed");
    const themeTxt = document.getElementById("themeTxt");
    themeBtn.classList.toggle("active", lightMode);
    themeLed.className = "led" + (lightMode ? " lit-blue" : "");
    themeTxt.textContent = lightMode ? "LIGHT" : "DARK";

    if (workspace) {
      workspace.setTheme(lightMode ? echoLightTheme : echoDarkTheme);
      updatePreviewAndCode();
    }
  }

  function initBlockly() {
    workspace = Blockly.inject("blocklyDiv", {
      toolbox: window.UGV_TOOLBOX,
      renderer: "zelos",
      theme: lightMode ? echoLightTheme : echoDarkTheme,
      media: "/static/blockly/media/",
      grid: {
        spacing: 24,
        length: 2,
        colour: lightMode ? "#c9d0d9" : "#1c2438",
        snap: true,
      },
      zoom: {
        controls: true,
        wheel: true,
        startScale: 0.9,
        maxScale: 1.8,
        minScale: 0.45,
      },
      trashcan: true,
    });

    Blockly.serialization.workspaces.load(DEFAULT_WORKSPACE, workspace);

    workspace.addChangeListener((e) => {
      if (e.type === Blockly.Events.BLOCK_MOVE && e.newParentId) {
        playClick("neutral");
      }
      updatePreviewAndCode();
    });

    window.addEventListener("resize", () => {
      Blockly.svgResize(workspace);
    });
  }

  // --- 2D Trajectory Simulation Preview ---
  function simulatePath(program) {
    const pts = [{ x: 0, y: 0, heading: 0, tag: "start" }];
    let x = 0, y = 0, heading = 0, totalDist = 0;

    function walk(nodes) {
      for (const n of nodes) {
        if (n.type === "repeat_times") {
          const count = Math.max(0, Math.min(50, n.count || 1));
          for (let i = 0; i < count; i++) walk(n.children || []);
        } else if (n.type === "move_straight") {
          const sign = n.direction === "forward" ? 1 : -1;
          const d = Math.abs(n.distance_m || 0);
          const rad = (heading * Math.PI) / 180;
          x += sign * d * Math.sin(rad);
          y += sign * d * Math.cos(rad);
          totalDist += d;
          pts.push({ x, y, heading, tag: "move" });
        } else if (n.type === "turn_angle") {
          const sign = n.direction === "right" ? 1 : -1;
          heading = (heading + sign * Math.abs(n.angle_deg || 0) + 360) % 360;
          pts.push({ x, y, heading, tag: "turn" });
        } else if (n.type === "drive_wheels") {
          const steps = 12;
          const dt = Math.max(0, n.duration_s || 0) / steps;
          const lin = ((n.left_v || 0) + (n.right_v || 0)) / 2;
          const angDegPerSec = (((n.left_v || 0) - (n.right_v || 0)) / 0.22) * (180 / Math.PI);
          for (let i = 0; i < steps; i++) {
            heading = (heading + angDegPerSec * dt + 360) % 360;
            const rad = (heading * Math.PI) / 180;
            x += lin * dt * Math.sin(rad);
            y += lin * dt * Math.cos(rad);
            totalDist += Math.abs(lin * dt);
            pts.push({ x, y, heading, tag: "move" });
          }
        } else if (n.type === "cam_angle") {
          pts.push({ x, y, heading, tag: "cam" });
        }
      }
    }

    walk(program);
    return { pts, totalDist };
  }

  function drawSimCanvas(program, livePose) {
    const canvas = document.getElementById("simCanvas");
    const ctx = canvas.getContext("2d");
    const W = canvas.width;
    const H = canvas.height;
    ctx.clearRect(0, 0, W, H);

    const { pts, totalDist } = simulatePath(program);
    document.getElementById("pathSummary").textContent = `${totalDist.toFixed(2)} m`;

    let minX = -0.6, maxX = 0.6, minY = -0.4, maxY = 0.8;
    for (const p of pts) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    if (livePose) {
      minX = Math.min(minX, livePose.x);
      maxX = Math.max(maxX, livePose.x);
      minY = Math.min(minY, livePose.y);
      maxY = Math.max(maxY, livePose.y);
    }

    const pad = 26;
    const spanX = Math.max(0.8, maxX - minX + 0.4);
    const spanY = Math.max(0.8, maxY - minY + 0.4);
    const scale = Math.min((W - pad * 2) / spanX, (H - pad * 2) / spanY);
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;

    const toScreen = (wx, wy) => ({
      sx: W / 2 + (wx - cx) * scale,
      sy: H / 2 - (wy - cy) * scale,
    });

    // Subtle Echo LCD grid
    ctx.strokeStyle = lightMode ? "rgba(19, 30, 43, 0.08)" : "rgba(148, 195, 255, 0.08)";
    ctx.lineWidth = 1;
    const gridStep = scale > 70 ? 0.5 : 1.0;
    const gx0 = Math.floor((minX - 1) / gridStep) * gridStep;
    const gx1 = Math.ceil((maxX + 1) / gridStep) * gridStep;
    const gy0 = Math.floor((minY - 1) / gridStep) * gridStep;
    const gy1 = Math.ceil((maxY + 1) / gridStep) * gridStep;
    for (let gx = gx0; gx <= gx1; gx += gridStep) {
      const p1 = toScreen(gx, gy0);
      const p2 = toScreen(gx, gy1);
      ctx.beginPath();
      ctx.moveTo(p1.sx, p1.sy);
      ctx.lineTo(p2.sx, p2.sy);
      ctx.stroke();
    }
    for (let gy = gy0; gy <= gy1; gy += gridStep) {
      const p1 = toScreen(gx0, gy);
      const p2 = toScreen(gx1, gy);
      ctx.beginPath();
      ctx.moveTo(p1.sx, p1.sy);
      ctx.lineTo(p2.sx, p2.sy);
      ctx.stroke();
    }

    // Planned trajectory (Echo Electric Cobalt with subtle glow)
    if (pts.length > 1) {
      ctx.save();
      ctx.strokeStyle = "#3d8ef0";
      ctx.shadowColor = "rgba(62, 141, 236, 0.55)";
      ctx.shadowBlur = lightMode ? 0 : 8;
      ctx.lineWidth = 2.5;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      const s0 = toScreen(pts[0].x, pts[0].y);
      ctx.moveTo(s0.sx, s0.sy);
      for (let i = 1; i < pts.length; i++) {
        const s = toScreen(pts[i].x, pts[i].y);
        ctx.lineTo(s.sx, s.sy);
      }
      ctx.stroke();
      ctx.restore();
    }

    // Camera scan points (Echo Violet)
    for (const p of pts) {
      if (p.tag === "cam") {
        const s = toScreen(p.x, p.y);
        ctx.fillStyle = "#7754f5";
        ctx.beginPath();
        ctx.arc(s.sx, s.sy, 4, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Start marker (Echo Teal)
    const startPt = toScreen(0, 0);
    ctx.save();
    ctx.fillStyle = "#33c3b5";
    ctx.shadowColor = "rgba(51, 195, 181, 0.7)";
    ctx.shadowBlur = lightMode ? 0 : 8;
    ctx.beginPath();
    ctx.arc(startPt.sx, startPt.sy, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Robot beacon triangle
    const pose = livePose || pts[pts.length - 1];
    const rp = toScreen(pose.x, pose.y);
    const rad = (pose.heading * Math.PI) / 180;
    ctx.save();
    ctx.translate(rp.sx, rp.sy);
    ctx.rotate(rad);
    const isRunning = lastStatus && lastStatus.running;
    ctx.fillStyle = isRunning ? "#f84b37" : "#3d8ef0";
    ctx.shadowColor = isRunning ? "rgba(248, 75, 55, 0.75)" : "rgba(61, 142, 240, 0.75)";
    ctx.shadowBlur = lightMode ? 0 : 10;
    ctx.strokeStyle = lightMode ? "#131e2b" : "#e9f0fa";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, -10);
    ctx.lineTo(7, 8);
    ctx.lineTo(0, 4);
    ctx.lineTo(-7, 8);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  function updatePreviewAndCode() {
    if (!workspace) return;
    const prog = window.workspaceToProgram(workspace);
    const livePose = lastStatus && lastStatus.running ? lastStatus.sim_pose : null;
    drawSimCanvas(prog, livePose);
    document.getElementById("pythonCode").textContent = window.programToPython(
      prog,
      currentCalib
    );
  }

  // --- API Helpers ---
  async function apiPost(url, payload) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload || {}),
    });
    return res.json();
  }

  async function runProgram() {
    playClick("primary");
    const program = window.workspaceToProgram(workspace);
    if (!program.length) {
      alert("Chưa có khối lệnh nào trên vùng làm việc!");
      return;
    }
    await apiPost("/api/run", { program });
    pollStatus();
  }

  async function stopNow() {
    playClick("stop");
    activeDriveKey = null;
    if (driveTimer) {
      clearInterval(driveTimer);
      driveTimer = null;
    }
    await apiPost("/api/stop", {});
    if (workspace) workspace.highlightBlock(null);
    pollStatus();
  }

  // --- Polling Status ---
  async function pollStatus() {
    try {
      const res = await fetch("/api/status");
      const st = await res.json();
      lastStatus = st;
      if (st.calib) currentCalib = st.calib;

      const modePill = document.getElementById("modePill");
      const modeLed = document.getElementById("modeLed");
      if (st.mode === "real") {
        modePill.textContent = `JETSON ${st.port.split(" ")[0]}`;
        modeLed.className = "led lit-teal";
      } else {
        modePill.textContent = "MOCK MODE";
        modeLed.className = "led lit-amber";
      }

      document.getElementById("voltPill").textContent = `${Number(st.voltage || 0).toFixed(2)} V`;
      document.getElementById("camAngles").textContent = `${st.cam_pan}°, ${st.cam_tilt}°`;
      document.getElementById("statusLabel").textContent = (st.current_label || "SẴN SÀNG").toUpperCase();
      document.getElementById("statusStep").textContent = `${st.step_index || 0} / ${st.total_steps || 0}`;

      const runLed = document.getElementById("runLed");
      runLed.className = "led " + (st.running ? "lit-blue" : "");

      if (workspace) {
        workspace.highlightBlock(st.running ? st.current_block_id : null);
      }

      const logBox = document.getElementById("logBox");
      const newText = (st.logs || []).join("\n");
      if (logBox.textContent !== newText) {
        logBox.textContent = newText || "Chưa có nhật ký.";
        logBox.scrollTop = logBox.scrollHeight;
      }

      if (st.running) {
        updatePreviewAndCode();
      }
    } catch {
      document.getElementById("modePill").textContent = "OFFLINE";
      document.getElementById("modeLed").className = "led lit-red";
    }
  }

  // --- Calibration & Presets ---
  async function loadCalibration() {
    const res = await fetch("/api/calibrate");
    const c = await res.json();
    currentCalib = c;
    document.getElementById("inpLRate").value = c.l_rate;
    document.getElementById("inpRRate").value = c.r_rate;
    document.getElementById("inpTurn90").value = c.turn_sec_per_90;
    document.getElementById("inpTurnSpd").value = c.turn_speed;
    document.getElementById("inpUart").value = c.uart_port;
    updatePreviewAndCode();
  }

  async function saveCalibration() {
    playClick("primary");
    const payload = {
      l_rate: parseFloat(document.getElementById("inpLRate").value),
      r_rate: parseFloat(document.getElementById("inpRRate").value),
      turn_sec_per_90: parseFloat(document.getElementById("inpTurn90").value),
      turn_speed: parseFloat(document.getElementById("inpTurnSpd").value),
      uart_port: document.getElementById("inpUart").value.trim(),
    };
    const res = await apiPost("/api/calibrate", payload);
    if (res.calib) currentCalib = res.calib;
    updatePreviewAndCode();
    pollStatus();
  }

  async function refreshPresets() {
    const res = await fetch("/api/presets");
    const data = await res.json();
    const list = document.getElementById("presetList");
    list.innerHTML = "";
    const items = data.presets || [];
    if (!items.length) {
      list.innerHTML = '<div class="hint-box"><span class="hint-sq"></span><span>Chưa có kịch bản nào được lưu.</span></div>';
      return;
    }
    for (const item of items) {
      const row = document.createElement("div");
      row.className = "preset-item";
      row.innerHTML = `
        <div>
          <strong>${item.name}</strong>
          <div class="preset-meta">${item.updated}</div>
        </div>
        <div class="quick-row">
          <button class="echo-btn echo-btn--sm echo-btn--primary" data-load="${item.name}">MỞ</button>
          <button class="echo-btn echo-btn--sm" data-del="${item.name}">XÓA</button>
        </div>
      `;
      list.appendChild(row);
    }

    list.querySelectorAll("[data-load]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        playClick("primary");
        const name = btn.getAttribute("data-load");
        const r = await fetch(`/api/presets/${encodeURIComponent(name)}`);
        const d = await r.json();
        if (d.workspace) {
          workspace.clear();
          Blockly.serialization.workspaces.load(d.workspace, workspace);
          updatePreviewAndCode();
        }
      });
    });

    list.querySelectorAll("[data-del]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        playClick("stop");
        const name = btn.getAttribute("data-del");
        await fetch(`/api/presets/${encodeURIComponent(name)}`, { method: "DELETE" });
        refreshPresets();
      });
    });
  }

  async function savePreset() {
    playClick("primary");
    const nameInput = document.getElementById("presetName");
    const name = nameInput.value.trim();
    if (!name) {
      alert("Hãy nhập tên kịch bản trước khi lưu!");
      return;
    }
    const state = Blockly.serialization.workspaces.save(workspace);
    await apiPost("/api/presets", { name, workspace: state });
    nameInput.value = "";
    refreshPresets();
  }

  // --- Keyboard Quick Drive ---
  function sendDriveKey(k) {
    const spd = Number(currentCalib.default_speed || 0.35);
    const tspd = Number(currentCalib.turn_speed || 0.3);
    let l = 0, r = 0;
    if (k === "w") { l = spd; r = spd; }
    else if (k === "s") { l = -spd; r = -spd; }
    else if (k === "a") { l = -tspd; r = tspd; }
    else if (k === "d") { l = tspd; r = -tspd; }
    apiPost("/api/manual", { action: "drive", l, r });
  }

  function setupEvents() {
    document.getElementById("runBtn").addEventListener("click", runProgram);
    document.getElementById("stopBtn").addEventListener("click", stopNow);
    document.getElementById("saveCalibBtn").addEventListener("click", saveCalibration);
    document.getElementById("savePresetBtn").addEventListener("click", savePreset);

    // Theme toggle
    document.getElementById("themeBtn").addEventListener("click", () => {
      playClick("neutral");
      applyTheme(!lightMode);
    });

    // Sound toggle
    const soundBtn = document.getElementById("soundBtn");
    const soundLed = document.getElementById("soundLed");
    soundBtn.addEventListener("click", () => {
      soundEnabled = !soundEnabled;
      soundBtn.classList.toggle("active", soundEnabled);
      soundLed.className = "led" + (soundEnabled ? " lit-blue" : "");
      if (soundEnabled) playClick("primary");
    });

    // Quick hardware actions
    document.getElementById("btnCamCenter").addEventListener("click", () => {
      playClick("neutral");
      apiPost("/api/manual", { action: "cam_center" });
    });
    document.getElementById("btnLedOn").addEventListener("click", () => {
      playClick("primary");
      apiPost("/api/manual", { action: "led", io4: 0, io5: 255 });
    });
    document.getElementById("btnLedOff").addEventListener("click", () => {
      playClick("neutral");
      apiPost("/api/manual", { action: "led", io4: 0, io5: 0 });
    });
    document.getElementById("btnClearBlocks").addEventListener("click", () => {
      playClick("stop");
      if (confirm("Xóa hết các khối trên vùng làm việc?")) {
        workspace.clear();
        updatePreviewAndCode();
      }
    });

    document.getElementById("copyPyBtn").addEventListener("click", async () => {
      playClick("primary");
      const code = document.getElementById("pythonCode").textContent;
      await navigator.clipboard.writeText(code);
      const btn = document.getElementById("copyPyBtn");
      btn.textContent = "ĐÃ COPY";
      setTimeout(() => (btn.textContent = "COPY"), 1200);
    });

    // Camera live toggle
    const camBtn = document.getElementById("camToggleBtn");
    const camBox = document.getElementById("cameraBox");
    camBtn.addEventListener("click", () => {
      playClick("neutral");
      camEnabled = !camEnabled;
      camBtn.classList.toggle("echo-btn--primary", camEnabled);
      if (camEnabled) {
        camBtn.textContent = "TẮT CAM";
        camBox.innerHTML = `<img src="/video_feed?t=${Date.now()}" alt="Live camera" onerror="this.parentElement.innerHTML='Không mở được camera (chế độ giả lập hoặc chưa cắm camera USB / đang bị app.py chiếm).'"/>`;
      } else {
        camBtn.textContent = "BẬT CAM";
        camBox.textContent = 'Đã tắt xem camera. Bấm "BẬT CAM" để mở lại.';
      }
    });

    // Segmented Control Tabs
    document.querySelectorAll(".seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        playClick("neutral");
        document.querySelectorAll(".seg-btn").forEach((b) => b.classList.remove("active"));
        document.querySelectorAll(".tab-pane").forEach((p) => p.classList.remove("active"));
        btn.classList.add("active");
        document.getElementById("tab-" + btn.dataset.tab).classList.add("active");
      });
    });

    // Quick keyboard toggle
    const kbdBtn = document.getElementById("kbdBtn");
    const kbdLed = document.getElementById("kbdLed");
    const kbdHint = document.getElementById("kbdHint");
    kbdBtn.addEventListener("click", () => {
      playClick("primary");
      kbdDriveEnabled = !kbdDriveEnabled;
      kbdBtn.classList.toggle("active", kbdDriveEnabled);
      kbdLed.className = "led" + (kbdDriveEnabled ? " lit-blue" : "");
      kbdHint.classList.toggle("visible", kbdDriveEnabled);
      if (!kbdDriveEnabled) stopNow();
    });

    document.addEventListener("keydown", (e) => {
      const tag = (e.target && e.target.tagName) || "";
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      if (e.code === "Space") {
        e.preventDefault();
        stopNow();
        return;
      }
      if (!kbdDriveEnabled) return;
      const k = e.key.toLowerCase();
      if (["w", "a", "s", "d"].includes(k)) {
        e.preventDefault();
        if (activeDriveKey !== k) {
          activeDriveKey = k;
          sendDriveKey(k);
          if (driveTimer) clearInterval(driveTimer);
          driveTimer = setInterval(() => sendDriveKey(activeDriveKey), 180);
        }
      } else if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) {
        e.preventDefault();
        let pan = (lastStatus && lastStatus.cam_pan) || 0;
        let tilt = (lastStatus && lastStatus.cam_tilt) || 0;
        if (e.key === "ArrowLeft") pan -= 15;
        if (e.key === "ArrowRight") pan += 15;
        if (e.key === "ArrowUp") tilt += 10;
        if (e.key === "ArrowDown") tilt -= 10;
        apiPost("/api/manual", { action: "cam_angle", pan, tilt });
      }
    });

    document.addEventListener("keyup", (e) => {
      if (!kbdDriveEnabled) return;
      if (e.key.toLowerCase() === activeDriveKey) {
        activeDriveKey = null;
        if (driveTimer) {
          clearInterval(driveTimer);
          driveTimer = null;
        }
        apiPost("/api/manual", { action: "drive", l: 0, r: 0 });
      }
    });

    window.addEventListener("blur", () => {
      if (activeDriveKey) stopNow();
    });
  }

  window.addEventListener("DOMContentLoaded", async () => {
    applyTheme(lightMode);
    initBlockly();
    setupEvents();
    await loadCalibration();
    await refreshPresets();
    await pollStatus();
    setInterval(() => {
      pollStatus();
    }, 220);
  });
})();
