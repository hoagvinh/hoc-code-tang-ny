// server.js
const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const path = require("path");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const fs = require("fs");

const app = express();
const server = http.createServer(app);
const io = new Server(server);

// --- cấu hình tài khoản admin ---
const ADMIN_USER = "admin";
const ADMIN_PASS_PLAIN = "password123"; // đổi tại đây
let ADMIN_PASS_HASH = bcrypt.hashSync(ADMIN_PASS_PLAIN, 10);

// --- file lưu tin nhắn ---
const DATA_FILE = path.join(__dirname, "messages.json");
let messages = fs.existsSync(DATA_FILE)
  ? JSON.parse(fs.readFileSync(DATA_FILE, "utf-8"))
  : [];

// --- file lưu khách hàng ---
const CUSTOMERS_FILE = path.join(__dirname, "customers.json");
if (!fs.existsSync(CUSTOMERS_FILE)) fs.writeFileSync(CUSTOMERS_FILE, "[]", "utf-8");

// --- hàm lưu tin nhắn ---
function saveMessages() {
  const now = Date.now();
  const twoDaysAgo = now - 2 * 24 * 60 * 60 * 1000;
  messages = messages.filter((m) => m.timestamp >= twoDaysAgo);
  fs.writeFileSync(DATA_FILE, JSON.stringify(messages, null, 2), "utf-8");
}

// --- token admin ---
const adminTokens = {};
function createAdminToken() {
  const token = crypto.randomBytes(24).toString("hex");
  adminTokens[token] = { createdAt: Date.now() };
  return token;
}
function isValidAdminToken(token) {
  const rec = adminTokens[token];
  return rec && Date.now() - rec.createdAt < 24 * 60 * 60 * 1000;
}

// --- routes ---
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

app.get("/admin-login", (_, res) => res.sendFile(path.join(__dirname, "public", "admin-login.html")));
app.get("/admin", (_, res) => res.sendFile(path.join(__dirname, "public", "admin.html")));

app.post("/api/admin-login", (req, res) => {
  const { username, password } = req.body || {};
  if (username !== ADMIN_USER || !bcrypt.compareSync(password, ADMIN_PASS_HASH))
    return res.status(401).json({ ok: false, message: "Sai username hoặc password" });

  const token = createAdminToken();
  res.json({ ok: true, token });
});

// --- socket.io ---
io.on("connection", (socket) => {
  const q = socket.handshake.query || {};
  const adminToken = q.adminToken;

  // phân biệt admin và user
  if (adminToken && isValidAdminToken(adminToken)) {
    socket.isAdmin = true;
    socket.join("admin");
    console.log("🔐 Admin connected:", socket.id);
  } else {
    socket.isAdmin = false;
    console.log("🟢 User connected:", socket.id);
  }

  // nhận thông tin người dùng
  socket.on("userInfo", (info) => {
    socket.data.name = info.name;
    socket.data.phone = info.phone;

    try {
      const customers = JSON.parse(fs.readFileSync(CUSTOMERS_FILE, "utf-8"));
      if (!customers.find((c) => c.phone === info.phone)) {
        customers.push({
          id: socket.id,
          name: info.name,
          phone: info.phone,
          joinedAt: new Date().toISOString(),
        });
        fs.writeFileSync(CUSTOMERS_FILE, JSON.stringify(customers, null, 2));
        console.log("📝 Đã lưu khách:", info.name, info.phone);
      }
    } catch (e) {
      console.error("❌ Lỗi lưu khách:", e);
    }

    io.to("admin").emit("newUser", { id: socket.id, name: info.name, phone: info.phone });
  });

  // khách gửi tin nhắn
  socket.on("userMessage", (data) => {
    if (!data.msg || !socket.data.name) return;

    const msg = {
      id: socket.id,
      name: socket.data.name,
      phone: socket.data.phone,
      msg: data.msg,
      sender: "user",
      timestamp: Date.now(),
    };
    messages.push(msg);
    saveMessages();

    io.to("admin").emit("chatMessage", msg); // gửi tới admin
    socket.emit("chatMessage", msg); // gửi lại chính mình
  });

  // admin gửi tin nhắn cho khách
  socket.on("adminMessage", (data) => {
    if (!socket.isAdmin) return;
    const msg = {
      id: data.to,
      msg: data.msg,
      sender: "admin",
      timestamp: Date.now(),
    };
    messages.push(msg);
    saveMessages();

    io.to(data.to).emit("chatMessage", msg); // gửi cho khách
  });

  socket.on("disconnect", () => {
    console.log("🔴 Disconnected:", socket.id);
  });
});

// --- khởi động ---
const PORT = 3000;
server.listen(PORT, () => console.log(`✅ Server running at http://localhost:${PORT}`));
