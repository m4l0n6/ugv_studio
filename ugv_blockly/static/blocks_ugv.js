/* Custom Scratch-style Blockly blocks for Waveshare UGV Rover PT Jetson Orin */

(function () {
  const UGV_BLOCKS = [
    // --- MOTION ---
    {
      type: "ugv_move_straight",
      message0: "%1 %2 mét  |  tốc độ %3 m/s",
      args0: [
        {
          type: "field_dropdown",
          name: "DIR",
          options: [
            ["Đi thẳng", "forward"],
            ["Đi lùi", "backward"],
          ],
        },
        {
          type: "field_number",
          name: "DIST",
          value: 0.6,
          min: 0.05,
          max: 20,
          precision: 0.05,
        },
        {
          type: "field_number",
          name: "SPEED",
          value: 0.35,
          min: 0.1,
          max: 1.0,
          precision: 0.05,
        },
      ],
      previousStatement: null,
      nextStatement: null,
      colour: "#2875cf",
      tooltip: "Di chuyển thẳng hoặc lùi theo quãng đường (mét) bằng lệnh T:1",
    },
    {
      type: "ugv_turn",
      message0: "%1 %2 độ",
      args0: [
        {
          type: "field_dropdown",
          name: "DIR",
          options: [
            ["Rẽ phải ↻", "right"],
            ["Rẽ trái ↺", "left"],
          ],
        },
        {
          type: "field_number",
          name: "ANGLE",
          value: 90,
          min: 5,
          max: 360,
          precision: 5,
        },
      ],
      previousStatement: null,
      nextStatement: null,
      colour: "#2875cf",
      tooltip: "Xoay tại chỗ theo góc (độ), tự tính thời gian từ thông số hiệu chỉnh 90°",
    },
    {
      type: "ugv_drive_wheels",
      message0: "Lái 2 bánh: Trái %1  Phải %2 (m/s) trong %3 giây",
      args0: [
        {
          type: "field_number",
          name: "LEFT",
          value: 0.35,
          min: -1.0,
          max: 1.0,
          precision: 0.05,
        },
        {
          type: "field_number",
          name: "RIGHT",
          value: 0.2,
          min: -1.0,
          max: 1.0,
          precision: 0.05,
        },
        {
          type: "field_number",
          name: "DUR",
          value: 1.5,
          min: 0.1,
          max: 30,
          precision: 0.1,
        },
      ],
      previousStatement: null,
      nextStatement: null,
      colour: "#185dab",
      tooltip: "Điều khiển trực tiếp vận tốc bánh trái/phải để đi cong (vi sai)",
    },
    {
      type: "ugv_stop",
      message0: "Dừng xe ngay",
      previousStatement: null,
      nextStatement: null,
      colour: "#f84b37",
      tooltip: "Gửi lệnh dừng ngay lập tức {\"T\":1,\"L\":0,\"R\":0}",
    },

    // --- CAMERA & PERIPHERALS ---
    {
      type: "ugv_cam_angle",
      message0: "Xoay camera  Ngang %1°  Dọc %2°",
      args0: [
        {
          type: "field_number",
          name: "PAN",
          value: 0,
          min: -180,
          max: 180,
          precision: 5,
        },
        {
          type: "field_number",
          name: "TILT",
          value: 0,
          min: -30,
          max: 90,
          precision: 5,
        },
      ],
      previousStatement: null,
      nextStatement: null,
      colour: "#7754f5",
      tooltip: "Điều khiển góc Pan-Tilt (T:133): Ngang -180..180°, Dọc -30..90°",
    },
    {
      type: "ugv_cam_center",
      message0: "Đưa camera về giữa (0°, 0°)",
      previousStatement: null,
      nextStatement: null,
      colour: "#7754f5",
      tooltip: "Đưa gimbal Pan-Tilt về hướng thẳng giữa",
    },
    {
      type: "ugv_led",
      message0: "Đèn LED  |  Cam (IO5): %1  |  Gầm (IO4): %2",
      args0: [
        {
          type: "field_number",
          name: "IO5",
          value: 255,
          min: 0,
          max: 255,
          precision: 1,
        },
        {
          type: "field_number",
          name: "IO4",
          value: 0,
          min: 0,
          max: 255,
          precision: 1,
        },
      ],
      previousStatement: null,
      nextStatement: null,
      colour: "#5b3fd6",
      tooltip: "Điều chỉnh độ sáng đèn LED 12V (0 = tắt, 255 = sáng tối đa, T:132)",
    },
    {
      type: "ugv_oled_text",
      message0: "Hiện OLED dòng %1 : %2",
      args0: [
        {
          type: "field_dropdown",
          name: "LINE",
          options: [
            ["0", "0"],
            ["1", "1"],
            ["2", "2"],
            ["3", "3"],
          ],
        },
        {
          type: "field_input",
          name: "TEXT",
          text: "UGV Rover",
        },
      ],
      previousStatement: null,
      nextStatement: null,
      colour: "#22a699",
      tooltip: "Hiển thị chữ lên màn hình OLED 4 dòng (T:3)",
    },
    {
      type: "ugv_oled_default",
      message0: "Khôi phục OLED mặc định",
      previousStatement: null,
      nextStatement: null,
      colour: "#22a699",
      tooltip: "Khôi phục màn hình OLED khởi động mặc định (T:-3)",
    },

    // --- CONTROL ---
    {
      type: "ugv_wait",
      message0: "Đợi %1 giây",
      args0: [
        {
          type: "field_number",
          name: "SEC",
          value: 1.0,
          min: 0.1,
          max: 60,
          precision: 0.1,
        },
      ],
      previousStatement: null,
      nextStatement: null,
      colour: "#d97706",
      tooltip: "Tạm dừng trước khi chạy khối tiếp theo",
    },
    {
      type: "ugv_repeat",
      message0: "Lặp lại %1 lần",
      args0: [
        {
          type: "field_number",
          name: "COUNT",
          value: 4,
          min: 1,
          max: 50,
          precision: 1,
        },
      ],
      message1: "thực hiện %1",
      args1: [
        {
          type: "input_statement",
          name: "DO",
        },
      ],
      previousStatement: null,
      nextStatement: null,
      colour: "#d97706",
      tooltip: "Lặp lại các khối bên trong N lần",
    },
  ];

  Blockly.defineBlocksWithJsonArray(UGV_BLOCKS);

  function chainToProgram(startBlock) {
    const steps = [];
    let b = startBlock;
    while (b) {
      if (b.isEnabled()) {
        const t = b.type;
        if (t === "ugv_move_straight") {
          steps.push({
            block_id: b.id,
            type: "move_straight",
            direction: b.getFieldValue("DIR"),
            distance_m: Number(b.getFieldValue("DIST")),
            speed_mps: Number(b.getFieldValue("SPEED")),
          });
        } else if (t === "ugv_turn") {
          steps.push({
            block_id: b.id,
            type: "turn_angle",
            direction: b.getFieldValue("DIR"),
            angle_deg: Number(b.getFieldValue("ANGLE")),
          });
        } else if (t === "ugv_drive_wheels") {
          steps.push({
            block_id: b.id,
            type: "drive_wheels",
            left_v: Number(b.getFieldValue("LEFT")),
            right_v: Number(b.getFieldValue("RIGHT")),
            duration_s: Number(b.getFieldValue("DUR")),
          });
        } else if (t === "ugv_stop") {
          steps.push({ block_id: b.id, type: "stop_robot" });
        } else if (t === "ugv_cam_angle") {
          steps.push({
            block_id: b.id,
            type: "cam_angle",
            pan: Number(b.getFieldValue("PAN")),
            tilt: Number(b.getFieldValue("TILT")),
            speed: 300,
            acc: 10,
          });
        } else if (t === "ugv_cam_center") {
          steps.push({ block_id: b.id, type: "cam_center" });
        } else if (t === "ugv_led") {
          steps.push({
            block_id: b.id,
            type: "led_ctrl",
            io4: Number(b.getFieldValue("IO4")),
            io5: Number(b.getFieldValue("IO5")),
          });
        } else if (t === "ugv_oled_text") {
          steps.push({
            block_id: b.id,
            type: "oled_text",
            line_num: Number(b.getFieldValue("LINE")),
            text: String(b.getFieldValue("TEXT") || ""),
          });
        } else if (t === "ugv_oled_default") {
          steps.push({ block_id: b.id, type: "oled_default" });
        } else if (t === "ugv_wait") {
          steps.push({
            block_id: b.id,
            type: "wait_sec",
            seconds: Number(b.getFieldValue("SEC")),
          });
        } else if (t === "ugv_repeat") {
          const inner = b.getInputTargetBlock("DO");
          steps.push({
            block_id: b.id,
            type: "repeat_times",
            count: Number(b.getFieldValue("COUNT")),
            children: chainToProgram(inner),
          });
        }
      }
      b = b.getNextBlock();
    }
    return steps;
  }

  window.UGV_TOOLBOX = {
    kind: "categoryToolbox",
    contents: [
      {
        kind: "category",
        name: "Di chuyển",
        colour: "#2875cf",
        contents: [
          { kind: "block", type: "ugv_move_straight" },
          { kind: "block", type: "ugv_turn" },
          { kind: "block", type: "ugv_drive_wheels" },
          { kind: "block", type: "ugv_stop" },
        ],
      },
      {
        kind: "category",
        name: "Camera & Đèn",
        colour: "#7754f5",
        contents: [
          { kind: "block", type: "ugv_cam_angle" },
          { kind: "block", type: "ugv_cam_center" },
          { kind: "block", type: "ugv_led" },
        ],
      },
      {
        kind: "category",
        name: "Màn hình OLED",
        colour: "#22a699",
        contents: [
          { kind: "block", type: "ugv_oled_text" },
          { kind: "block", type: "ugv_oled_default" },
        ],
      },
      {
        kind: "category",
        name: "Điều khiển",
        colour: "#d97706",
        contents: [
          { kind: "block", type: "ugv_wait" },
          { kind: "block", type: "ugv_repeat" },
        ],
      },
    ],
  };

  window.workspaceToProgram = function (workspace) {
    // Sort top blocks top-to-bottom so visual order matches execution order
    const topBlocks = workspace
      .getTopBlocks(true)
      .filter((b) => !b.isInsertionMarker());
    const allSteps = [];
    for (const tb of topBlocks) {
      allSteps.push(...chainToProgram(tb));
    }
    return allSteps;
  };

  function emitPythonNodes(nodes, indent, calib) {
    const pad = " ".repeat(indent);
    const lines = [];
    for (const n of nodes) {
      if (n.type === "repeat_times") {
        lines.push(`${pad}for _ in range(${n.count}):`);
        const body = emitPythonNodes(n.children || [], indent + 4, calib);
        lines.push(...(body.length ? body : [`${pad}    pass`]));
      } else if (n.type === "move_straight") {
        const sign = n.direction === "forward" ? 1 : -1;
        const v = (sign * n.speed_mps).toFixed(2);
        const dur = (n.distance_m / Math.max(0.1, n.speed_mps)).toFixed(2);
        lines.push(`${pad}drive_for(${v}, ${v}, ${dur})  # ${n.direction === "forward" ? "Đi thẳng" : "Đi lùi"} ${n.distance_m}m`);
      } else if (n.type === "turn_angle") {
        const sign = n.direction === "right" ? 1 : -1;
        const ts = Number(calib.turn_speed || 0.3);
        const lv = (sign * ts).toFixed(2);
        const rv = (-sign * ts).toFixed(2);
        const dur = ((n.angle_deg / 90.0) * Number(calib.turn_sec_per_90 || 1.1)).toFixed(2);
        lines.push(`${pad}drive_for(${lv}, ${rv}, ${dur})  # ${sign > 0 ? "Rẽ phải" : "Rẽ trái"} ${n.angle_deg}°`);
      } else if (n.type === "drive_wheels") {
        lines.push(`${pad}drive_for(${n.left_v.toFixed(2)}, ${n.right_v.toFixed(2)}, ${n.duration_s.toFixed(2)})`);
      } else if (n.type === "stop_robot") {
        lines.push(`${pad}base.send_command({"T": 1, "L": 0, "R": 0})`);
      } else if (n.type === "cam_angle") {
        lines.push(`${pad}base.gimbal_ctrl(${n.pan}, ${n.tilt}, 300, 10)`);
        lines.push(`${pad}time.sleep(0.6)`);
      } else if (n.type === "cam_center") {
        lines.push(`${pad}base.gimbal_ctrl(0, 0, 300, 10)`);
        lines.push(`${pad}time.sleep(0.6)`);
      } else if (n.type === "led_ctrl") {
        lines.push(`${pad}base.lights_ctrl(${n.io4}, ${n.io5})`);
      } else if (n.type === "oled_text") {
        lines.push(`${pad}base.send_command({"T": 3, "lineNum": ${n.line_num}, "Text": ${JSON.stringify(n.text)}})`);
      } else if (n.type === "oled_default") {
        lines.push(`${pad}base.send_command({"T": -3})`);
      } else if (n.type === "wait_sec") {
        lines.push(`${pad}time.sleep(${n.seconds})`);
      }
    }
    return lines;
  }

  window.programToPython = function (program, calib) {
    const c = calib || {};
    const port = c.uart_port || "/dev/ttyTHS1";
    const lr = Number(c.l_rate ?? 1.0).toFixed(2);
    const rr = Number(c.r_rate ?? 1.0).toFixed(2);
    const header = [
      "import time",
      "from base_ctrl import BaseController",
      "",
      `base = BaseController('${port}', 115200)`,
      `base.send_command({"T": 900, "main": ${c.main_type ?? 2}, "module": ${c.module_type ?? 0}})`,
      `base.send_command({"T": 138, "L": ${lr}, "R": ${rr}})`,
      "time.sleep(0.3)",
      "",
      "def drive_for(left_v, right_v, duration):",
      "    end_t = time.monotonic() + duration",
      "    while time.monotonic() < end_t:",
      '        base.send_command({"T": 1, "L": left_v, "R": right_v})',
      "        time.sleep(min(0.18, max(0.0, end_t - time.monotonic())))",
      '    base.send_command({"T": 1, "L": 0, "R": 0})',
      "",
      "try:",
    ];
    const body = emitPythonNodes(program, 4, c);
    if (!body.length) body.push("    pass  # Kéo khối lệnh vào vùng làm việc");
    const footer = [
      "finally:",
      '    base.send_command({"T": 1, "L": 0, "R": 0})',
    ];
    return [...header, ...body, ...footer].join("\n");
  };
})();
