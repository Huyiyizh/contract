const net = require("node:net");
const tls = require("node:tls");
const { SMTP_CONFIG } = require("../config/appConfig");

function readLine(socket) {
  return new Promise((resolve, reject) => {
    let buffer = "";
    const onData = (chunk) => {
      buffer += chunk.toString("utf8");
      const lines = buffer.split(/\r?\n/).filter(Boolean);
      const last = lines[lines.length - 1] || "";
      if (/^\d{3} /.test(last)) {
        socket.off("data", onData);
        resolve(buffer);
      }
    };
    socket.on("data", onData);
    socket.once("error", reject);
  });
}

async function sendCommand(socket, command, expected) {
  if (command) socket.write(`${command}\r\n`);
  const response = await readLine(socket);
  if (expected && !response.startsWith(expected)) {
    throw new Error(`SMTP command failed: ${command || "connect"}`);
  }
  return response;
}

function openSocket() {
  return new Promise((resolve, reject) => {
    const socket = SMTP_CONFIG.secure
      ? tls.connect(SMTP_CONFIG.port, SMTP_CONFIG.host, { servername: SMTP_CONFIG.host }, () => resolve(socket))
      : net.connect(SMTP_CONFIG.port, SMTP_CONFIG.host, () => resolve(socket));
    socket.setTimeout(15000);
    socket.once("timeout", () => {
      socket.destroy();
      reject(new Error("SMTP timeout"));
    });
    socket.once("error", reject);
  });
}

function encodeHeader(value) {
  return `=?UTF-8?B?${Buffer.from(value, "utf8").toString("base64")}?=`;
}

async function sendEmail({ to, subject, text }) {
  if (!SMTP_CONFIG.user || !SMTP_CONFIG.pass) {
    throw new Error("SMTP account is not configured");
  }

  const socket = await openSocket();
  try {
    await sendCommand(socket, "", "220");
    await sendCommand(socket, `EHLO ${SMTP_CONFIG.host}`, "250");
    await sendCommand(socket, "AUTH LOGIN", "334");
    await sendCommand(socket, Buffer.from(SMTP_CONFIG.user).toString("base64"), "334");
    await sendCommand(socket, Buffer.from(SMTP_CONFIG.pass).toString("base64"), "235");
    await sendCommand(socket, `MAIL FROM:<${SMTP_CONFIG.from}>`, "250");
    await sendCommand(socket, `RCPT TO:<${to}>`, "250");
    await sendCommand(socket, "DATA", "354");

    const message = [
      `From: ${encodeHeader("合同回款管理系统")} <${SMTP_CONFIG.from}>`,
      `To: <${to}>`,
      `Subject: ${encodeHeader(subject)}`,
      "MIME-Version: 1.0",
      'Content-Type: text/plain; charset="UTF-8"',
      "Content-Transfer-Encoding: 8bit",
      "",
      text,
      ".",
      "",
    ].join("\r\n");
    await sendCommand(socket, message, "250");
    await sendCommand(socket, "QUIT", "221");
  } finally {
    socket.end();
  }
}

module.exports = { sendEmail };
