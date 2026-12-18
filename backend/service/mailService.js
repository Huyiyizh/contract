const net = require("node:net");
const tls = require("node:tls");
const { SMTP_CONFIG } = require("../config/appConfig");

function readLine(socket) {
  return new Promise((resolve, reject) => {
    let buffer = "";
    const cleanup = () => {
      socket.off("data", onData);
      socket.off("error", onError);
      socket.off("end", onEnd);
      socket.off("close", onEnd);
    };
    const onError = (error) => {
      cleanup();
      reject(error);
    };
    const onEnd = () => onError(new Error("SMTP connection closed before its response"));
    const onData = (chunk) => {
      buffer += chunk.toString("utf8");
      // A response can span TCP chunks. Wait for a complete final SMTP line.
      const lines = buffer.slice(0, buffer.lastIndexOf("\n") + 1).split(/\r?\n/).filter(Boolean);
      const last = lines[lines.length - 1] || "";
      if (/^\d{3} /.test(last)) {
        cleanup();
        resolve(buffer);
      }
    };
    if (socket.destroyed) {
      reject(new Error("SMTP connection is closed"));
      return;
    }
    socket.on("data", onData);
    socket.once("error", onError);
    socket.once("end", onEnd);
    socket.once("close", onEnd);
  });
}

async function sendCommand(socket, command, expected) {
  const pendingResponse = readLine(socket);
  // DATA already ends in CRLF after its terminator. Appending another CRLF
  // sends an empty SMTP command whose reply can be mistaken for QUIT's reply.
  if (command) socket.write(command.endsWith("\r\n") ? command : `${command}\r\n`);
  const response = await pendingResponse;
  if (expected && !response.startsWith(expected)) {
    // Commands can contain the SMTP password or a verification code.
    throw new Error(`Unexpected SMTP response (expected ${expected}, received ${response.slice(0, 3)})`);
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
    try {
      await sendCommand(socket, "QUIT", "221");
    } catch (error) {
      // The server already accepted the message. Session cleanup cannot undo
      // delivery and must not tell the user that sending their code failed.
      console.error("SMTP session close failed:", error.message);
    }
  } finally {
    socket.end();
  }
}

module.exports = { sendEmail };
