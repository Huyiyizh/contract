const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const filename = path.join(__dirname, "../backend/service/mailService.js");
const source = fs.readFileSync(filename, "utf8");
const username = "synthetic-smtp@example.invalid";
const password = "Synthetic_SMTP_Secret";
const message = { to: "synthetic-recipient@example.invalid", subject: "Synthetic verification", text: "Synthetic verification code 123456" };

function transport({ secure = false, fragmented = false, failureAt = -1, closeAt = -1, credentials = true } = {}) {
  const warnings = [];
  let socket;
  let connectionType;
  class Socket extends EventEmitter {
    constructor() {
      super();
      this.destroyed = false;
      this.commands = [];
      this.awaitingRemainder = false;
      this.prematureCommands = 0;
    }
    setTimeout(value) { this.timeout = value; }
    write(command) {
      if (this.awaitingRemainder) this.prematureCommands += 1;
      const index = this.commands.push(command) - 1;
      if (index === closeAt) {
        queueMicrotask(() => { this.destroyed = true; this.emit("end"); this.emit("close"); });
        return true;
      }
      const replies = ["250 hello", "334 username", "334 password", "235 authenticated", "250 sender", "250 recipient", "354 message", "250 accepted", "221 goodbye"];
      this.reply(index === failureAt ? "500 synthetic rejection" : replies[index]);
      return true;
    }
    reply(text) {
      if (fragmented) {
        this.awaitingRemainder = true;
        queueMicrotask(() => {
          this.emit("data", Buffer.from(text.slice(0, 4)));
          setImmediate(() => {
            this.awaitingRemainder = false;
            this.emit("data", Buffer.from(text.slice(4) + "\r\n"));
          });
        });
      } else queueMicrotask(() => this.emit("data", Buffer.from(text + "\r\n")));
    }
    end() { this.destroyed = true; queueMicrotask(() => this.emit("close")); }
    destroy() { this.destroyed = true; queueMicrotask(() => this.emit("close")); }
  }
  function connect(type, connected) {
    connectionType = type;
    socket = new Socket();
    queueMicrotask(() => { connected(); socket.reply("220 synthetic SMTP"); });
    return socket;
  }
  const sandbox = {
    Buffer, module: { exports: {} }, console: { error: (...args) => warnings.push(args.join(" ")) },
    require(name) {
      if (name === "node:net") return { connect: (port, host, connected) => connect("net", connected) };
      if (name === "node:tls") return { connect: (port, host, options, connected) => connect("tls", connected) };
      if (name === "../config/appConfig") return { SMTP_CONFIG: { secure, port: 2525, host: "127.0.0.1", user: credentials ? username : "", pass: credentials ? password : "", from: username } };
      throw new Error(`Unexpected dependency ${name}`);
    },
  };
  vm.runInNewContext(source, sandbox, { filename });
  return { sendEmail: sandbox.module.exports.sendEmail, inspect: () => ({ socket, warnings, connectionType }) };
}

test("SMTP DATA ends in exactly one terminator and preserves the mail envelope and content", async () => {
  const client = transport();
  await client.sendEmail(message);
  const { socket, connectionType } = client.inspect();
  assert.equal(connectionType, "net");
  assert.equal(socket.commands.length, 9);
  assert.equal(socket.commands[4], `MAIL FROM:<${username}>\r\n`);
  assert.equal(socket.commands[5], `RCPT TO:<${message.to}>\r\n`);
  const body = socket.commands[7];
  assert.match(body, /Content-Type: text\/plain; charset="UTF-8"/);
  assert.ok(body.includes(message.text));
  assert.ok(body.endsWith("\r\n.\r\n"));
  assert.equal(body.endsWith("\r\n.\r\n\r\n"), false);
  assert.equal(socket.commands[8], "QUIT\r\n");
  assert.equal(socket.destroyed, true);
});

test("SMTP uses TLS when configured and removes each response's event listeners", async () => {
  const client = transport({ secure: true });
  await client.sendEmail(message);
  const { socket, connectionType } = client.inspect();
  assert.equal(connectionType, "tls");
  assert.ok(socket.listenerCount("error") <= 1);
  assert.equal(socket.listenerCount("data"), 0);
  assert.equal(socket.listenerCount("end"), 0);
  assert.equal(socket.listenerCount("close"), 0);
});

test("SMTP waits for complete response lines split across TCP chunks", async () => {
  const client = transport({ fragmented: true });
  await client.sendEmail(message);
  const { socket } = client.inspect();
  assert.equal(socket.prematureCommands, 0);
  assert.equal(socket.commands.length, 9);
});

test("an unexpected SMTP response rejects before delivery without exposing credentials or code", async () => {
  for (const failureAt of [3, 7]) {
    const client = transport({ failureAt });
    await assert.rejects(client.sendEmail(message), (error) => {
      assert.match(error.message, /Unexpected SMTP response/);
      for (const secret of [password, Buffer.from(password).toString("base64"), message.text, "123456"]) {
        assert.equal(error.message.includes(secret), false);
      }
      return true;
    });
    assert.equal(client.inspect().socket.destroyed, true);
  }
});

test("SMTP disconnects reject the pending command and clean up its listeners", { timeout: 1000 }, async () => {
  const client = transport({ closeAt: 2 });
  await assert.rejects(client.sendEmail(message), /SMTP connection closed/);
  const { socket } = client.inspect();
  assert.equal(socket.listenerCount("data"), 0);
  assert.equal(socket.listenerCount("end"), 0);
  assert.equal(socket.listenerCount("close"), 0);
  assert.ok(socket.listenerCount("error") <= 1);
});

test("a failed QUIT cannot turn an already accepted message into a send failure", async () => {
  const client = transport({ failureAt: 8 });
  await client.sendEmail(message);
  const { socket, warnings } = client.inspect();
  assert.equal(socket.commands.length, 9);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /SMTP session close failed/);
  assert.equal(warnings[0].includes(password), false);
  assert.equal(socket.destroyed, true);
});

test("unconfigured SMTP is rejected before opening any connection", async () => {
  const client = transport({ credentials: false });
  await assert.rejects(client.sendEmail(message), /SMTP account is not configured/);
  assert.equal(client.inspect().socket, undefined);
});
