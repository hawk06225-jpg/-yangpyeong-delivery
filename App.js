import { useState, useEffect, useRef, useCallback } from "react";
import { db } from "./firebase";
import { ref, onValue, set, update, remove, push, get } from "firebase/database";

// ─── Helpers ────────────────────────────────────────────────
const formatPeso = (n) =>
  `₱${Number(n || 0).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fmtDate = (d) =>
  new Date(d).toLocaleDateString("en-PH", { month: "short", day: "numeric", year: "numeric" });
const fmtTime = (d) =>
  new Date(d).toLocaleTimeString("en-PH", { hour: "2-digit", minute: "2-digit" });
const todayStr = () => new Date().toISOString().slice(0, 10);
const nowISO = () => new Date().toISOString();

const STATUS = { PENDING: "pending", PICKED_UP: "picked_up", EN_ROUTE: "en_route", DELIVERED: "delivered", CANCELLED: "cancelled" };
const STATUS_META = {
  pending:   { label: "Pending",    emoji: "⏳", bg: "#FFF3E0", fg: "#E65100", dot: "#FF9800" },
  picked_up: { label: "Picked Up",  emoji: "📦", bg: "#E8EAF6", fg: "#283593", dot: "#5C6BC0" },
  en_route:  { label: "En Route",   emoji: "🏍️", bg: "#E3F2FD", fg: "#0D47A1", dot: "#2196F3" },
  delivered: { label: "Delivered",  emoji: "✅", bg: "#E8F5E9", fg: "#1B5E20", dot: "#4CAF50" },
  cancelled: { label: "Cancelled",  emoji: "❌", bg: "#FFEBEE", fg: "#B71C1C", dot: "#F44336" },
};

// ─── Sound Engine ────────────────────────────────────────────
function playSound(type) {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const sequences = {
      new_order: [[523, 0, 0.15], [659, 0.15, 0.15], [784, 0.3, 0.2]],
      picked_up: [[440, 0, 0.1], [550, 0.1, 0.2]],
      en_route:  [[392, 0, 0.1], [523, 0.1, 0.1], [659, 0.2, 0.15], [784, 0.35, 0.2]],
      delivered: [[523, 0, 0.1], [659, 0.1, 0.1], [784, 0.2, 0.1], [1047, 0.3, 0.3], [784, 0.6, 0.1], [1047, 0.7, 0.4]],
    };
    (sequences[type] || sequences.new_order).forEach(([freq, start, dur]) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.connect(g); g.connect(ctx.destination);
      o.frequency.value = freq;
      o.type = "sine";
      g.gain.setValueAtTime(0.3, ctx.currentTime + start);
      g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + start + dur);
      o.start(ctx.currentTime + start);
      o.stop(ctx.currentTime + start + dur + 0.05);
    });
  } catch {}
}

// ─── Confetti ────────────────────────────────────────────────
function Confetti({ onDone }) {
  useEffect(() => { const t = setTimeout(onDone, 3000); return () => clearTimeout(t); }, [onDone]);
  const pieces = Array.from({ length: 60 }, (_, i) => ({
    id: i, x: Math.random() * 100, delay: Math.random() * 1.5,
    color: ["#FF6B35","#FFD700","#4CAF50","#2196F3","#E91E63","#9C27B0"][i % 6],
    shape: i % 3 === 0 ? "★" : i % 3 === 1 ? "●" : "■",
    size: 12 + Math.random() * 16,
  }));
  return (
    <div style={{ position:"fixed",inset:0,pointerEvents:"none",zIndex:9999,overflow:"hidden" }}>
      {pieces.map(p => (
        <div key={p.id} style={{
          position:"absolute", left:`${p.x}%`, top:"-10%",
          fontSize:`${p.size}px`, color:p.color,
          animation:`fall 3s ${p.delay}s linear forwards`,
        }}>{p.shape}</div>
      ))}
      <div style={{
        position:"absolute",top:"40%",left:"50%",transform:"translate(-50%,-50%)",
        fontSize:"clamp(28px,6vw,56px)",fontWeight:900,
        background:"linear-gradient(135deg,#FF6B35,#FFD700)",
        WebkitBackgroundClip:"text",WebkitTextFillColor:"transparent",
        animation:"popIn 0.5s ease-out",textAlign:"center",
        filter:"drop-shadow(0 4px 16px rgba(255,107,53,0.5))",
      }}>🎉 DELIVERED!</div>
      <style>{`
        @keyframes fall { to { transform: translateY(110vh) rotate(720deg); opacity:0; } }
        @keyframes popIn { from { transform:translate(-50%,-50%) scale(0); } to { transform:translate(-50%,-50%) scale(1); } }
      `}</style>
    </div>
  );
}

// ─── Toast ───────────────────────────────────────────────────
function Toast({ message, onDone }) {
  useEffect(() => { const t = setTimeout(onDone, 2800); return () => clearTimeout(t); }, [onDone]);
  return (
    <div style={{
      position:"fixed",top:16,left:"50%",transform:"translateX(-50%)",
      background:"#1a1a2e",color:"#fff",padding:"12px 24px",borderRadius:12,
      boxShadow:"0 8px 32px rgba(0,0,0,0.3)",zIndex:9998,fontSize:14,fontWeight:600,
      animation:"slideDown 0.3s ease-out",whiteSpace:"nowrap",
    }}>{message}
      <style>{`@keyframes slideDown{from{transform:translateX(-50%) translateY(-20px);opacity:0}}`}</style>
    </div>
  );
}

// ─── Order Number Generator ───────────────────────────────────
async function generateOrderNumber() {
  const now = new Date();
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const yyyy = now.getFullYear();
  const today = todayStr();
  const counterRef = ref(db, `counters/${yyyy}${mm}`);
  const snap = await get(counterRef);
  const count = (snap.val() || 0) + 1;
  await set(counterRef, count);
  return `ORD-${mm}-${yyyy}-${String(count).padStart(3, "0")}`;
}

// ─── Default Users ────────────────────────────────────────────
const DEFAULT_USERS = {
  admin_default: { username: "admin", password: "admin123", name: "Admin", role: "admin" },
  driver_default: { username: "driver", password: "driver123", name: "Driver 1", role: "driver" },
};

// ─── Main App ─────────────────────────────────────────────────
export default function App() {
  const [currentUser, setCurrentUser] = useState(null);
  const [users, setUsers] = useState({});
  const [deliveries, setDeliveries] = useState({});
  const [logs, setLogs] = useState([]);
  const [settings, setSettings] = useState({ restaurantName: "Yangpyeong Haejang Guk", defaultFoodFee: "", defaultDeliveryFee: "", soundEnabled: true });
  const [tab, setTab] = useState("dashboard");
  const [adminTab, setAdminTab] = useState("users");
  const [toast, setToast] = useState(null);
  const [confetti, setConfetti] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loginForm, setLoginForm] = useState({ username: "", password: "" });
  const [loginError, setLoginError] = useState("");

  // ── Firebase listeners ──────────────────────────────────────
  useEffect(() => {
    const usersRef = ref(db, "users");
    let firstLoad = true;
    const unsubUsers = onValue(usersRef, async snap => {
      const data = snap.val() || {};
      if (Object.keys(data).length === 0) {
        await set(ref(db, "users"), DEFAULT_USERS);
        setUsers(DEFAULT_USERS);
      } else {
        setUsers(data);
      }
      if (firstLoad) { firstLoad = false; setLoading(false); }
    }, (error) => {
      console.error("Firebase error:", error);
      setLoading(false);
    });
    const delivRef = ref(db, "deliveries");
    const unsubDeliv = onValue(delivRef, snap => setDeliveries(snap.val() || {}));
    const logsRef = ref(db, "logs");
    const unsubLogs = onValue(logsRef, snap => {
      const data = snap.val() || {};
      const arr = Object.values(data).sort((a, b) => new Date(b.time) - new Date(a.time)).slice(0, 500);
      setLogs(arr);
    });
    const settingsRef = ref(db, "settings");
    const unsubSettings = onValue(settingsRef, snap => {
      if (snap.val()) setSettings(s => ({ ...s, ...snap.val() }));
    });
    return () => { unsubUsers(); unsubDeliv(); unsubLogs(); unsubSettings(); };
  }, []);

  // ── Restore session ──────────────────────────────────────────
  useEffect(() => {
    const saved = sessionStorage.getItem("yhg_user");
    if (saved) { try { setCurrentUser(JSON.parse(saved)); } catch {} }
  }, []);

  const addLog = useCallback((action, detail) => {
    const logRef = push(ref(db, "logs"));
    set(logRef, { action, detail, user: currentUser?.name || "System", time: nowISO() });
  }, [currentUser]);

  const showToast = (msg) => setToast(msg);

  // ── Auth ──────────────────────────────────────────────────────
  const handleLogin = () => {
    const user = Object.entries(users).find(
      ([, u]) => u.username === loginForm.username && u.password === loginForm.password
    );
    if (!user) { setLoginError("Invalid username or password"); return; }
    const [uid, udata] = user;
    const session = { uid, ...udata };
    setCurrentUser(session);
    sessionStorage.setItem("yhg_user", JSON.stringify(session));
    setLoginError("");
    const logRef = push(ref(db, "logs"));
    set(logRef, { action: "LOGIN", detail: `${udata.name} logged in`, user: udata.name, time: nowISO() });
  };

  const handleLogout = () => {
    addLog("LOGOUT", `${currentUser.name} logged out`);
    setCurrentUser(null);
    sessionStorage.removeItem("yhg_user");
    setTab("dashboard");
  };

  // ── Delivery CRUD ─────────────────────────────────────────────
  const createDelivery = async (form) => {
    const orderNum = await generateOrderNumber();
    const id = push(ref(db, "deliveries")).key;
    const delivery = {
      id, orderNumber: orderNum,
      customerName: form.customerName, phone: form.phone, address: form.address,
      foodFee: parseFloat(form.foodFee) || 0, deliveryFee: parseFloat(form.deliveryFee) || 0,
      notes: form.notes || "", assignedDriver: form.assignedDriver || "",
      status: STATUS.PENDING,
      trail: [{ status: STATUS.PENDING, time: nowISO(), by: currentUser.name, note: "Order created" }],
      createdAt: nowISO(), proofPhoto: null,
    };
    await set(ref(db, `deliveries/${id}`), delivery);
    addLog("CREATE", `New order ${orderNum} for ${form.customerName}`);
    if (settings.soundEnabled) playSound("new_order");
    showToast(`✅ Order ${orderNum} created!`);
    return delivery;
  };

  const updateStatus = async (delivery, newStatus, note) => {
    const trail = [...(delivery.trail || []), { status: newStatus, time: nowISO(), by: currentUser.name, note: note || STATUS_META[newStatus].label }];
    await update(ref(db, `deliveries/${delivery.id}`), { status: newStatus, trail });
    addLog("STATUS", `${delivery.orderNumber} → ${STATUS_META[newStatus].label}`);
    if (settings.soundEnabled) {
      if (newStatus === STATUS.PICKED_UP) playSound("picked_up");
      else if (newStatus === STATUS.EN_ROUTE) playSound("en_route");
      else if (newStatus === STATUS.DELIVERED) { playSound("delivered"); setConfetti(true); }
    } else if (newStatus === STATUS.DELIVERED) setConfetti(true);
    showToast(`${STATUS_META[newStatus].emoji} Marked as ${STATUS_META[newStatus].label}`);
  };

  const deleteDelivery = async (id, orderNum) => {
    await remove(ref(db, `deliveries/${id}`));
    addLog("DELETE", `Deleted order ${orderNum}`);
    showToast("🗑️ Order deleted");
  };

  const saveProofPhoto = async (id, photoData) => {
    await update(ref(db, `deliveries/${id}`), { proofPhoto: photoData });
    addLog("PHOTO", `Proof photo saved for order`);
    showToast("📸 Proof photo saved!");
  };

  const exportCSV = () => {
    const rows = [["Order #","Customer","Phone","Address","Food Fee","Delivery Fee","Status","Driver","Date"]];
    Object.values(deliveries).forEach(d => rows.push([
      d.orderNumber, d.customerName, d.phone, d.address,
      d.foodFee, d.deliveryFee, d.status, d.assignedDriver, fmtDate(d.createdAt)
    ]));
    const csv = rows.map(r => r.map(c => `"${c}"`).join(",")).join("\n");
    const a = document.createElement("a"); a.href = "data:text/csv," + encodeURIComponent(csv);
    a.download = `YHG-Deliveries-${todayStr()}.csv`; a.click();
    addLog("EXPORT", "CSV exported");
  };

  const resetMonth = async () => {
    if (!window.confirm("Export & reset all deliveries for the new month?")) return;
    exportCSV();
    const updates = {};
    Object.keys(deliveries).forEach(k => { updates[`deliveries/${k}`] = null; });
    await update(ref(db), updates);
    addLog("RESET", "Monthly reset performed");
    showToast("🔄 Monthly reset done! CSV downloaded.");
  };

  const saveSettings = async (newSettings) => {
    await set(ref(db, "settings"), newSettings);
    setSettings(newSettings);
    addLog("SETTINGS", "Settings updated");
    showToast("⚙️ Settings saved!");
  };

  // ── Users CRUD ────────────────────────────────────────────────
  const saveUser = async (uid, data) => {
    await set(ref(db, `users/${uid}`), data);
    addLog("USER", `User ${data.name} saved`);
    showToast("👤 User saved!");
  };
  const deleteUser = async (uid, name) => {
    await remove(ref(db, `users/${uid}`));
    addLog("USER", `User ${name} deleted`);
    showToast("🗑️ User deleted");
  };

  // ── Computed ──────────────────────────────────────────────────
  const delivList = Object.values(deliveries).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  const drivers = Object.entries(users).filter(([, u]) => u.role === "driver");
  const myDeliveries = currentUser?.role === "driver"
    ? delivList.filter(d => !d.assignedDriver || d.assignedDriver === currentUser.uid || d.assignedDriver === currentUser.username)
    : delivList;
  const todayDeliveries = delivList.filter(d => d.createdAt?.slice(0, 10) === todayStr());
  const totalFoodRevenue = delivList.filter(d => d.status === STATUS.DELIVERED).reduce((s, d) => s + (d.foodFee || 0), 0);
  const totalDeliveryFees = delivList.filter(d => d.status === STATUS.DELIVERED).reduce((s, d) => s + (d.deliveryFee || 0), 0);
  const todayRevenue = todayDeliveries.filter(d => d.status === STATUS.DELIVERED).reduce((s, d) => s + (d.foodFee || 0) + (d.deliveryFee || 0), 0);

  if (loading) return (
    <div style={{ display:"flex",alignItems:"center",justifyContent:"center",height:"100vh",background:"#f8f9fa",flexDirection:"column",gap:16 }}>
      <div style={{ width:56,height:56,borderRadius:"50%",border:"4px solid #FF6B35",borderTopColor:"transparent",animation:"spin 0.8s linear infinite" }} />
      <p style={{ color:"#666",fontWeight:600 }}>Connecting to database…</p>
      <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>
    </div>
  );

  if (!currentUser) return <LoginScreen loginForm={loginForm} setLoginForm={setLoginForm} loginError={loginError} onLogin={handleLogin} restaurantName={settings.restaurantName} />;

  return (
    <div style={{ fontFamily:"'Segoe UI',system-ui,sans-serif",background:"#f0f2f5",minHeight:"100vh",maxWidth:480,margin:"0 auto",position:"relative" }}>
      {confetti && <Confetti onDone={() => setConfetti(false)} />}
      {toast && <Toast message={toast} onDone={() => setToast(null)} />}

      {/* Header */}
      <div style={{ background:"linear-gradient(135deg,#c0392b,#e74c3c)",padding:"12px 16px",display:"flex",alignItems:"center",justifyContent:"space-between",position:"sticky",top:0,zIndex:100,boxShadow:"0 2px 8px rgba(0,0,0,0.2)" }}>
        <div style={{ display:"flex",alignItems:"center",gap:10 }}>
          <img src="/logo.png" alt="Logo" style={{ width:36,height:36,borderRadius:8,objectFit:"cover" }} onError={e=>e.target.style.display="none"} />
          <div>
            <div style={{ color:"#fff",fontWeight:800,fontSize:13,lineHeight:1 }}>YHG Delivery</div>
            <div style={{ color:"rgba(255,255,255,0.8)",fontSize:11 }}>{currentUser.name} · {currentUser.role}</div>
          </div>
        </div>
        <button onClick={handleLogout} style={{ background:"rgba(255,255,255,0.2)",border:"none",color:"#fff",padding:"6px 12px",borderRadius:8,cursor:"pointer",fontSize:12,fontWeight:600 }}>Logout</button>
      </div>

      {/* Tabs */}
      <div style={{ display:"flex",background:"#fff",borderBottom:"1px solid #e0e0e0",overflowX:"auto",position:"sticky",top:60,zIndex:99 }}>
        {[
          { key:"dashboard", label:"Dashboard", emoji:"📊" },
          { key:"deliveries", label:"Orders", emoji:"📋" },
          { key:"earnings", label:"Earnings", emoji:"💰" },
          ...(currentUser.role === "admin" ? [{ key:"admin", label:"Admin", emoji:"⚙️" }] : []),
        ].map(t => (
          <button key={t.key} onClick={() => setTab(t.key)} style={{
            flex:1,padding:"10px 8px",border:"none",background:"none",cursor:"pointer",
            fontSize:11,fontWeight:700,color:tab===t.key?"#c0392b":"#666",
            borderBottom:tab===t.key?"3px solid #c0392b":"3px solid transparent",
            whiteSpace:"nowrap",transition:"color 0.2s",
          }}>{t.emoji} {t.label}</button>
        ))}
      </div>

      {/* Content */}
      <div style={{ padding:16,paddingBottom:80 }}>
        {tab === "dashboard" && <DashboardTab deliveries={myDeliveries} todayRevenue={todayRevenue} totalFoodRevenue={totalFoodRevenue} totalDeliveryFees={totalDeliveryFees} currentUser={currentUser} onExport={exportCSV} onReset={resetMonth} onNewOrder={() => setTab("deliveries")} />}
        {tab === "deliveries" && <DeliveriesTab deliveries={myDeliveries} currentUser={currentUser} users={users} drivers={drivers} settings={settings} onCreate={createDelivery} onUpdateStatus={updateStatus} onDelete={deleteDelivery} onSavePhoto={saveProofPhoto} />}
        {tab === "earnings" && <EarningsTab deliveries={delivList} currentUser={currentUser} users={users} />}
        {tab === "admin" && currentUser.role === "admin" && <AdminTab adminTab={adminTab} setAdminTab={setAdminTab} users={users} deliveries={delivList} logs={logs} settings={settings} currentUser={currentUser} onSaveUser={saveUser} onDeleteUser={deleteUser} onSaveSettings={saveSettings} onUpdateDelivery={async (id, data) => { await update(ref(db, `deliveries/${id}`), data); showToast("✏️ Order updated!"); }} />}
      </div>
    </div>
  );
}

// ─── Login Screen ─────────────────────────────────────────────
function LoginScreen({ loginForm, setLoginForm, loginError, onLogin, restaurantName }) {
  return (
    <div style={{ minHeight:"100vh",background:"linear-gradient(160deg,#c0392b 0%,#922b21 50%,#1a1a2e 100%)",display:"flex",alignItems:"center",justifyContent:"center",padding:16 }}>
      <div style={{ background:"#fff",borderRadius:20,padding:32,width:"100%",maxWidth:360,boxShadow:"0 20px 60px rgba(0,0,0,0.3)" }}>
        <div style={{ textAlign:"center",marginBottom:28 }}>
          <img src="/logo.png" alt="Logo" style={{ width:72,height:72,borderRadius:16,objectFit:"cover",marginBottom:12 }} onError={e=>e.target.style.display="none"} />
          <h1 style={{ margin:0,fontSize:20,fontWeight:900,color:"#c0392b" }}>{restaurantName}</h1>
          <p style={{ margin:"4px 0 0",color:"#888",fontSize:13 }}>Delivery Management</p>
        </div>
        <div style={{ display:"flex",flexDirection:"column",gap:12 }}>
          <input value={loginForm.username} onChange={e=>setLoginForm(f=>({...f,username:e.target.value}))}
            placeholder="Username" onKeyDown={e=>e.key==="Enter"&&onLogin()}
            style={{ padding:"12px 16px",borderRadius:10,border:"1px solid #ddd",fontSize:15,outline:"none" }} />
          <input type="password" value={loginForm.password} onChange={e=>setLoginForm(f=>({...f,password:e.target.value}))}
            placeholder="Password" onKeyDown={e=>e.key==="Enter"&&onLogin()}
            style={{ padding:"12px 16px",borderRadius:10,border:"1px solid #ddd",fontSize:15,outline:"none" }} />
          {loginError && <p style={{ color:"#c0392b",fontSize:13,margin:0,textAlign:"center" }}>{loginError}</p>}
          <button onClick={onLogin} style={{ padding:"13px",background:"linear-gradient(135deg,#c0392b,#e74c3c)",color:"#fff",border:"none",borderRadius:10,fontSize:16,fontWeight:800,cursor:"pointer" }}>Sign In 🔐</button>
        </div>
      </div>
    </div>
  );
}

// ─── Dashboard Tab ────────────────────────────────────────────
function DashboardTab({ deliveries, todayRevenue, totalFoodRevenue, totalDeliveryFees, currentUser, onExport, onReset, onNewOrder }) {
  const pending = deliveries.filter(d => d.status === STATUS.PENDING).length;
  const inTransit = deliveries.filter(d => d.status === STATUS.EN_ROUTE || d.status === STATUS.PICKED_UP).length;
  const delivered = deliveries.filter(d => d.status === STATUS.DELIVERED).length;
  const stats = [
    { label:"Today's Revenue", value:formatPeso(todayRevenue), emoji:"📅", color:"#2196F3" },
    { label:"Total Food Sales", value:formatPeso(totalFoodRevenue), emoji:"🍽️", color:"#4CAF50" },
    { label:"Total Delivery Fees", value:formatPeso(totalDeliveryFees), emoji:"🏍️", color:"#FF9800" },
    { label:"Grand Total", value:formatPeso(totalFoodRevenue + totalDeliveryFees), emoji:"💰", color:"#9C27B0" },
    { label:"Pending", value:pending, emoji:"⏳", color:"#E65100" },
    { label:"In Transit", value:inTransit, emoji:"🏍️", color:"#0D47A1" },
    { label:"Delivered", value:delivered, emoji:"✅", color:"#1B5E20" },
  ];
  return (
    <div>
      <div style={{ display:"flex",gap:8,marginBottom:16 }}>
        {currentUser.role === "admin" && (
          <>
            <button onClick={onNewOrder} style={{ flex:1,padding:"11px",background:"linear-gradient(135deg,#c0392b,#e74c3c)",color:"#fff",border:"none",borderRadius:10,fontWeight:700,cursor:"pointer",fontSize:13 }}>+ New Order</button>
            <button onClick={onExport} style={{ padding:"11px 14px",background:"#1976D2",color:"#fff",border:"none",borderRadius:10,fontWeight:700,cursor:"pointer",fontSize:13 }}>📥 CSV</button>
            <button onClick={onReset} style={{ padding:"11px 14px",background:"#7B1FA2",color:"#fff",border:"none",borderRadius:10,fontWeight:700,cursor:"pointer",fontSize:13 }}>🔄</button>
          </>
        )}
      </div>
      <div style={{ display:"grid",gridTemplateColumns:"1fr 1fr",gap:10,marginBottom:16 }}>
        {stats.map(s => (
          <div key={s.label} style={{ background:"#fff",borderRadius:12,padding:"14px 12px",boxShadow:"0 2px 8px rgba(0,0,0,0.07)",borderLeft:`4px solid ${s.color}` }}>
            <div style={{ fontSize:11,color:"#888",fontWeight:600 }}>{s.emoji} {s.label}</div>
            <div style={{ fontSize:20,fontWeight:900,color:s.color,marginTop:4 }}>{s.value}</div>
          </div>
        ))}
      </div>
      <div style={{ background:"#fff",borderRadius:12,padding:14,boxShadow:"0 2px 8px rgba(0,0,0,0.07)" }}>
        <h3 style={{ margin:"0 0 10px",fontSize:13,fontWeight:700,color:"#333" }}>📋 Recent Activity</h3>
        {deliveries.slice(0, 8).map(d => (
          <div key={d.id} style={{ display:"flex",alignItems:"center",justifyContent:"space-between",padding:"8px 0",borderBottom:"1px solid #f5f5f5" }}>
            <div>
              <div style={{ fontWeight:700,fontSize:12,color:"#c0392b" }}>{d.orderNumber}</div>
              <div style={{ fontSize:12,color:"#333" }}>{d.customerName}</div>
            </div>
            <StatusBadge status={d.status} />
          </div>
        ))}
        {deliveries.length === 0 && <p style={{ color:"#aaa",fontSize:13,textAlign:"center" }}>No orders yet</p>}
      </div>
    </div>
  );
}

// ─── Deliveries Tab ───────────────────────────────────────────
function DeliveriesTab({ deliveries, currentUser, users, drivers, settings, onCreate, onUpdateStatus, onDelete, onSavePhoto }) {
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const [showForm, setShowForm] = useState(false);
  const [selected, setSelected] = useState(null);
  const [form, setForm] = useState({ customerName:"", phone:"", address:"", foodFee: settings.defaultFoodFee || "", deliveryFee: settings.defaultDeliveryFee || "", notes:"", assignedDriver:"" });

  const filtered = deliveries.filter(d => {
    const matchSearch = d.customerName?.toLowerCase().includes(search.toLowerCase()) || d.orderNumber?.toLowerCase().includes(search.toLowerCase());
    const matchFilter = filter === "all" || d.status === filter;
    return matchSearch && matchFilter;
  });

  const handleCreate = async () => {
    if (!form.customerName || !form.address) { alert("Customer name and address are required"); return; }
    await onCreate(form);
    setForm({ customerName:"", phone:"", address:"", foodFee: settings.defaultFoodFee || "", deliveryFee: settings.defaultDeliveryFee || "", notes:"", assignedDriver:"" });
    setShowForm(false);
  };

  if (selected) return <DeliveryDetail delivery={selected} currentUser={currentUser} users={users} onBack={() => setSelected(null)} onUpdateStatus={async (d, s, n) => { await onUpdateStatus(d, s, n); setSelected(prev => ({...prev, status:s})); }} onDelete={async (id, num) => { await onDelete(id, num); setSelected(null); }} onSavePhoto={onSavePhoto} />;

  return (
    <div>
      <div style={{ display:"flex",gap:8,marginBottom:12 }}>
        <input value={search} onChange={e=>setSearch(e.target.value)} placeholder="🔍 Search orders…"
          style={{ flex:1,padding:"10px 12px",borderRadius:10,border:"1px solid #ddd",fontSize:14,outline:"none" }} />
        {currentUser.role === "admin" && (
          <button onClick={() => setShowForm(true)} style={{ padding:"10px 14px",background:"#c0392b",color:"#fff",border:"none",borderRadius:10,fontWeight:700,cursor:"pointer",fontSize:13,whiteSpace:"nowrap" }}>+ New</button>
        )}
      </div>
      <div style={{ display:"flex",gap:6,marginBottom:12,overflowX:"auto",paddingBottom:4 }}>
        {["all","pending","picked_up","en_route","delivered","cancelled"].map(s => (
          <button key={s} onClick={() => setFilter(s)} style={{
            padding:"6px 12px",borderRadius:20,border:"none",cursor:"pointer",whiteSpace:"nowrap",fontSize:12,fontWeight:600,
            background:filter===s?"#c0392b":"#fff",color:filter===s?"#fff":"#666",
            boxShadow:"0 1px 4px rgba(0,0,0,0.1)",
          }}>{s === "all" ? "All" : STATUS_META[s]?.label}</button>
        ))}
      </div>

      {showForm && currentUser.role === "admin" && (
        <div style={{ background:"#fff",borderRadius:12,padding:16,marginBottom:16,boxShadow:"0 2px 12px rgba(0,0,0,0.1)" }}>
          <h3 style={{ margin:"0 0 12px",color:"#c0392b",fontSize:15 }}>New Order</h3>
          {[["customerName","Customer Name*","text"],["phone","Phone","tel"],["address","Delivery Address*","text"],["foodFee","Food Fee (₱)","decimal"],["deliveryFee","Delivery Fee (₱)","decimal"],["notes","Notes","text"]].map(([k,ph,mode]) => (
            <input key={k} value={form[k]} onChange={e=>setForm(f=>({...f,[k]:e.target.value}))} placeholder={ph} inputMode={mode}
              style={{ width:"100%",padding:"10px 12px",borderRadius:8,border:"1px solid #ddd",fontSize:14,marginBottom:8,boxSizing:"border-box",outline:"none" }} />
          ))}
          <select value={form.assignedDriver} onChange={e=>setForm(f=>({...f,assignedDriver:e.target.value}))}
            style={{ width:"100%",padding:"10px 12px",borderRadius:8,border:"1px solid #ddd",fontSize:14,marginBottom:12,outline:"none",background:"#fff" }}>
            <option value="">Assign Driver (optional)</option>
            {drivers.map(([uid, u]) => <option key={uid} value={uid}>{u.name}</option>)}
          </select>
          <div style={{ display:"flex",gap:8 }}>
            <button onClick={handleCreate} style={{ flex:1,padding:"11px",background:"#c0392b",color:"#fff",border:"none",borderRadius:10,fontWeight:700,cursor:"pointer" }}>Create Order</button>
            <button onClick={() => setShowForm(false)} style={{ padding:"11px 16px",background:"#f5f5f5",color:"#666",border:"none",borderRadius:10,cursor:"pointer" }}>Cancel</button>
          </div>
        </div>
      )}

      {filtered.map(d => (
        <div key={d.id} onClick={() => setSelected(d)} style={{ background:"#fff",borderRadius:12,padding:14,marginBottom:10,boxShadow:"0 2px 8px rgba(0,0,0,0.07)",cursor:"pointer",borderLeft:`4px solid ${STATUS_META[d.status]?.dot || "#ccc"}` }}>
          <div style={{ display:"flex",justifyContent:"space-between",alignItems:"flex-start" }}>
            <div>
              <div style={{ fontWeight:800,fontSize:12,color:"#c0392b" }}>{d.orderNumber}</div>
              <div style={{ fontWeight:700,fontSize:14,color:"#1a1a2e",marginTop:2 }}>{d.customerName}</div>
              <div style={{ fontSize:12,color:"#888",marginTop:2 }}>📍 {d.address}</div>
            </div>
            <StatusBadge status={d.status} />
          </div>
          <div style={{ display:"flex",justifyContent:"space-between",marginTop:8,fontSize:12,color:"#555" }}>
            <span>🍽️ {formatPeso(d.foodFee)} &nbsp; 🏍️ {formatPeso(d.deliveryFee)}</span>
            <span>{fmtTime(d.createdAt)}</span>
          </div>
          {d.assignedDriver && (
            <div style={{ fontSize:11,color:"#888",marginTop:4 }}>👤 {users[d.assignedDriver]?.name || d.assignedDriver}</div>
          )}
          {/* Driver action buttons */}
          {currentUser.role === "driver" && (
            <div style={{ display:"flex",gap:6,marginTop:10 }} onClick={e=>e.stopPropagation()}>
              {d.status === STATUS.PENDING && <QuickBtn label="📦 Pick Up" color="#5C6BC0" onClick={() => onUpdateStatus(d, STATUS.PICKED_UP)} />}
              {d.status === STATUS.PICKED_UP && <QuickBtn label="🏍️ En Route" color="#2196F3" onClick={() => onUpdateStatus(d, STATUS.EN_ROUTE)} />}
              {d.status === STATUS.EN_ROUTE && <QuickBtn label="✅ Delivered" color="#4CAF50" onClick={() => onUpdateStatus(d, STATUS.DELIVERED)} />}
            </div>
          )}
        </div>
      ))}
      {filtered.length === 0 && <p style={{ textAlign:"center",color:"#aaa",fontSize:14,marginTop:32 }}>No orders found</p>}
    </div>
  );
}

// ─── Delivery Detail ──────────────────────────────────────────
function DeliveryDetail({ delivery, currentUser, users, onBack, onUpdateStatus, onDelete, onSavePhoto }) {
  const [d, setD] = useState(delivery);
  const camRef = useRef();

  // Keep fresh data
  useEffect(() => {
    const unsub = onValue(ref(db, `deliveries/${delivery.id}`), snap => { if (snap.val()) setD(snap.val()); });
    return unsub;
  }, [delivery.id]);

  const takePhoto = () => camRef.current?.click();
  const handlePhoto = (e) => {
    const file = e.target.files[0]; if (!file) return;
    const reader = new FileReader();
    reader.onload = async (ev) => { await onSavePhoto(d.id, ev.target.result); };
    reader.readAsDataURL(file);
  };

  return (
    <div>
      <button onClick={onBack} style={{ background:"none",border:"none",color:"#c0392b",fontWeight:700,cursor:"pointer",fontSize:14,marginBottom:12,padding:0 }}>← Back</button>
      <div style={{ background:"#fff",borderRadius:12,padding:16,boxShadow:"0 2px 8px rgba(0,0,0,0.07)" }}>
        <div style={{ display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:12 }}>
          <div style={{ fontSize:20,fontWeight:900,color:"#c0392b" }}>{d.orderNumber}</div>
          <StatusBadge status={d.status} />
        </div>
        <InfoRow label="Customer" value={d.customerName} />
        <InfoRow label="Phone" value={d.phone || "—"} />
        <InfoRow label="Address" value={d.address} />
        <InfoRow label="Food Fee" value={formatPeso(d.foodFee)} />
        <InfoRow label="Delivery Fee" value={formatPeso(d.deliveryFee)} />
        <InfoRow label="Total" value={formatPeso((d.foodFee||0) + (d.deliveryFee||0))} bold />
        {d.notes && <InfoRow label="Notes" value={d.notes} />}
        {d.assignedDriver && <InfoRow label="Driver" value={users[d.assignedDriver]?.name || d.assignedDriver} />}
        <InfoRow label="Created" value={`${fmtDate(d.createdAt)} ${fmtTime(d.createdAt)}`} />

        {/* Trail */}
        {d.trail?.length > 0 && (
          <div style={{ marginTop:16 }}>
            <h3 style={{ margin:"0 0 10px",fontSize:13,fontWeight:700,color:"#333" }}>📜 Delivery Trail</h3>
            {d.trail.map((t, i) => (
              <div key={i} style={{ display:"flex",gap:10,marginBottom:10 }}>
                <div style={{ width:10,height:10,borderRadius:"50%",background:STATUS_META[t.status]?.dot||"#ccc",marginTop:4,flexShrink:0 }} />
                <div>
                  <div style={{ fontWeight:700,fontSize:12 }}>{STATUS_META[t.status]?.label} — <span style={{ color:"#888" }}>{t.by}</span></div>
                  <div style={{ fontSize:11,color:"#aaa" }}>{fmtDate(t.time)} {fmtTime(t.time)}</div>
                  {t.note && <div style={{ fontSize:12,color:"#555" }}>{t.note}</div>}
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Status buttons */}
        <div style={{ display:"flex",flexDirection:"column",gap:8,marginTop:16 }}>
          {d.status === STATUS.PENDING && <QuickBtn label="📦 Mark Picked Up" color="#5C6BC0" onClick={() => onUpdateStatus(d, STATUS.PICKED_UP)} />}
          {d.status === STATUS.PICKED_UP && <QuickBtn label="🏍️ Mark En Route" color="#2196F3" onClick={() => onUpdateStatus(d, STATUS.EN_ROUTE)} />}
          {d.status === STATUS.EN_ROUTE && <QuickBtn label="✅ Mark Delivered" color="#4CAF50" onClick={() => onUpdateStatus(d, STATUS.DELIVERED)} />}
          {(d.status === STATUS.PENDING || d.status === STATUS.PICKED_UP || d.status === STATUS.EN_ROUTE) && (
            <QuickBtn label="❌ Cancel" color="#F44336" onClick={() => onUpdateStatus(d, STATUS.CANCELLED)} />
          )}
        </div>

        {/* Proof photo */}
        <div style={{ marginTop:16 }}>
          <h3 style={{ margin:"0 0 10px",fontSize:13,fontWeight:700,color:"#333" }}>📸 Proof of Delivery</h3>
          {d.proofPhoto ? <img src={d.proofPhoto} alt="Proof" style={{ width:"100%",borderRadius:10,objectFit:"cover",maxHeight:240 }} />
            : <p style={{ color:"#aaa",fontSize:13 }}>No photo yet</p>}
          <input ref={camRef} type="file" accept="image/*" capture="environment" style={{ display:"none" }} onChange={handlePhoto} />
          <button onClick={takePhoto} style={{ width:"100%",padding:"11px",background:"#607D8B",color:"#fff",border:"none",borderRadius:10,fontWeight:700,cursor:"pointer",marginTop:8 }}>📷 {d.proofPhoto ? "Retake Photo" : "Take Proof Photo"}</button>
        </div>

        {currentUser.role === "admin" && (
          <button onClick={() => { if (window.confirm("Delete this order?")) onDelete(d.id, d.orderNumber); }}
            style={{ width:"100%",padding:"11px",background:"#FFEBEE",color:"#c0392b",border:"none",borderRadius:10,fontWeight:700,cursor:"pointer",marginTop:10 }}>🗑️ Delete Order</button>
        )}
      </div>
    </div>
  );
}

// ─── Earnings Tab ─────────────────────────────────────────────
function EarningsTab({ deliveries, currentUser, users }) {
  const delivered = deliveries.filter(d => d.status === STATUS.DELIVERED);
  const driverStats = {};
  Object.entries(users).forEach(([uid, u]) => {
    if (u.role !== "driver") return;
    const mine = delivered.filter(d => d.assignedDriver === uid || d.assignedDriver === u.username);
    driverStats[uid] = { name: u.name, count: mine.length, deliveryFees: mine.reduce((s,d) => s+(d.deliveryFee||0),0), foodFees: mine.reduce((s,d) => s+(d.foodFee||0),0) };
  });
  const totalFood = delivered.reduce((s,d) => s+(d.foodFee||0), 0);
  const totalDelivery = delivered.reduce((s,d) => s+(d.deliveryFee||0), 0);

  // 7-day data
  const last7 = Array.from({length:7}, (_,i) => {
    const d = new Date(); d.setDate(d.getDate() - (6-i));
    const str = d.toISOString().slice(0,10);
    const dayDelivs = delivered.filter(x => x.createdAt?.slice(0,10) === str);
    return { label: d.toLocaleDateString("en-PH",{weekday:"short"}), total: dayDelivs.reduce((s,x) => s+(x.foodFee||0)+(x.deliveryFee||0),0) };
  });
  const maxBar = Math.max(...last7.map(d => d.total), 1);

  const myStats = currentUser.role === "driver" ? driverStats[currentUser.uid] : null;

  return (
    <div>
      {currentUser.role === "admin" ? (
        <>
          <div style={{ display:"grid",gridTemplateColumns:"1fr 1fr",gap:10,marginBottom:16 }}>
            {[
              {label:"Food Revenue",value:formatPeso(totalFood),color:"#4CAF50",emoji:"🍽️"},
              {label:"Delivery Fees",value:formatPeso(totalDelivery),color:"#FF9800",emoji:"🏍️"},
              {label:"Grand Total",value:formatPeso(totalFood+totalDelivery),color:"#9C27B0",emoji:"💰"},
              {label:"Total Orders",value:delivered.length,color:"#2196F3",emoji:"📦"},
            ].map(s => (
              <div key={s.label} style={{ background:"#fff",borderRadius:12,padding:14,boxShadow:"0 2px 8px rgba(0,0,0,0.07)",borderLeft:`4px solid ${s.color}` }}>
                <div style={{ fontSize:11,color:"#888" }}>{s.emoji} {s.label}</div>
                <div style={{ fontSize:18,fontWeight:900,color:s.color,marginTop:4 }}>{s.value}</div>
              </div>
            ))}
          </div>
          {/* 7-day chart */}
          <div style={{ background:"#fff",borderRadius:12,padding:14,marginBottom:16,boxShadow:"0 2px 8px rgba(0,0,0,0.07)" }}>
            <h3 style={{ margin:"0 0 12px",fontSize:13,fontWeight:700 }}>📈 Last 7 Days</h3>
            <div style={{ display:"flex",gap:8,alignItems:"flex-end",height:80 }}>
              {last7.map((d,i) => (
                <div key={i} style={{ flex:1,display:"flex",flexDirection:"column",alignItems:"center",gap:4 }}>
                  <div style={{ width:"100%",background:"linear-gradient(180deg,#e74c3c,#c0392b)",borderRadius:"4px 4px 0 0",height:`${Math.max((d.total/maxBar)*70,2)}px`,transition:"height 0.3s" }} />
                  <div style={{ fontSize:10,color:"#888" }}>{d.label}</div>
                </div>
              ))}
            </div>
          </div>
          {/* Driver breakdown */}
          <div style={{ background:"#fff",borderRadius:12,padding:14,boxShadow:"0 2px 8px rgba(0,0,0,0.07)" }}>
            <h3 style={{ margin:"0 0 12px",fontSize:13,fontWeight:700 }}>🏍️ Driver Breakdown</h3>
            {Object.values(driverStats).map(ds => (
              <div key={ds.name} style={{ padding:"10px 0",borderBottom:"1px solid #f5f5f5" }}>
                <div style={{ fontWeight:700,fontSize:13 }}>{ds.name}</div>
                <div style={{ fontSize:12,color:"#555",marginTop:2 }}>{ds.count} orders · Food: {formatPeso(ds.foodFees)} · Delivery: {formatPeso(ds.deliveryFees)}</div>
              </div>
            ))}
          </div>
        </>
      ) : (
        <div style={{ background:"#fff",borderRadius:12,padding:16 }}>
          <h3 style={{ margin:"0 0 12px",color:"#c0392b" }}>My Earnings</h3>
          <div style={{ fontSize:28,fontWeight:900,color:"#4CAF50" }}>{formatPeso(myStats?.deliveryFees||0)}</div>
          <div style={{ color:"#888",fontSize:13 }}>Delivery fees from {myStats?.count||0} orders</div>
        </div>
      )}
    </div>
  );
}

// ─── Admin Tab ────────────────────────────────────────────────
function AdminTab({ adminTab, setAdminTab, users, deliveries, logs, settings, currentUser, onSaveUser, onDeleteUser, onSaveSettings, onUpdateDelivery }) {
  const [editUser, setEditUser] = useState(null);
  const [newUser, setNewUser] = useState({ username:"", password:"", name:"", role:"driver" });
  const [showNewUser, setShowNewUser] = useState(false);
  const [editDelivery, setEditDelivery] = useState(null);
  const [settingsForm, setSettingsForm] = useState(settings);

  const generateUID = () => "user_" + Math.random().toString(36).slice(2, 9);

  return (
    <div>
      <div style={{ display:"flex",gap:6,marginBottom:16,overflowX:"auto" }}>
        {[["users","👥 Users"],["transactions","📋 Orders"],["logs","📜 Logs"],["settings","⚙️ Settings"]].map(([k,l]) => (
          <button key={k} onClick={() => setAdminTab(k)} style={{ padding:"8px 14px",borderRadius:20,border:"none",cursor:"pointer",fontWeight:700,fontSize:12,background:adminTab===k?"#c0392b":"#fff",color:adminTab===k?"#fff":"#666",whiteSpace:"nowrap",boxShadow:"0 1px 4px rgba(0,0,0,0.1)" }}>{l}</button>
        ))}
      </div>

      {adminTab === "users" && (
        <div>
          {showNewUser && (
            <div style={{ background:"#fff",borderRadius:12,padding:16,marginBottom:12,boxShadow:"0 2px 8px rgba(0,0,0,0.08)" }}>
              <h3 style={{ margin:"0 0 12px",color:"#c0392b",fontSize:14 }}>Add New User</h3>
              {[["name","Full Name"],["username","Username"],["password","Password"]].map(([k,ph]) => (
                <input key={k} value={newUser[k]} onChange={e=>setNewUser(u=>({...u,[k]:e.target.value}))} placeholder={ph}
                  style={{ width:"100%",padding:"10px 12px",borderRadius:8,border:"1px solid #ddd",marginBottom:8,fontSize:14,boxSizing:"border-box",outline:"none" }} />
              ))}
              <select value={newUser.role} onChange={e=>setNewUser(u=>({...u,role:e.target.value}))}
                style={{ width:"100%",padding:"10px 12px",borderRadius:8,border:"1px solid #ddd",marginBottom:12,fontSize:14,outline:"none",background:"#fff" }}>
                <option value="driver">Driver</option>
                <option value="admin">Admin</option>
              </select>
              <div style={{ display:"flex",gap:8 }}>
                <button onClick={async () => { const uid = generateUID(); await onSaveUser(uid, newUser); setNewUser({username:"",password:"",name:"",role:"driver"}); setShowNewUser(false); }} style={{ flex:1,padding:"11px",background:"#c0392b",color:"#fff",border:"none",borderRadius:10,fontWeight:700,cursor:"pointer" }}>Add User</button>
                <button onClick={() => setShowNewUser(false)} style={{ padding:"11px 14px",background:"#f5f5f5",color:"#666",border:"none",borderRadius:10,cursor:"pointer" }}>Cancel</button>
              </div>
            </div>
          )}
          {!showNewUser && <button onClick={() => setShowNewUser(true)} style={{ width:"100%",padding:"11px",background:"#c0392b",color:"#fff",border:"none",borderRadius:10,fontWeight:700,cursor:"pointer",marginBottom:12 }}>+ Add User</button>}
          {Object.entries(users).map(([uid, u]) => (
            <div key={uid} style={{ background:"#fff",borderRadius:12,padding:14,marginBottom:10,boxShadow:"0 2px 8px rgba(0,0,0,0.07)" }}>
              {editUser === uid ? (
                <EditUserForm user={u} onSave={async (data) => { await onSaveUser(uid, data); setEditUser(null); }} onCancel={() => setEditUser(null)} />
              ) : (
                <div style={{ display:"flex",justifyContent:"space-between",alignItems:"center" }}>
                  <div>
                    <div style={{ fontWeight:700,fontSize:14 }}>{u.name} <span style={{ fontSize:11,color:"#888",background:"#f5f5f5",padding:"2px 8px",borderRadius:20,marginLeft:4 }}>{u.role}</span></div>
                    <div style={{ fontSize:12,color:"#888",marginTop:2 }}>@{u.username} · 🔑 {u.password}</div>
                  </div>
                  <div style={{ display:"flex",gap:6 }}>
                    <button onClick={() => setEditUser(uid)} style={{ padding:"6px 12px",background:"#E3F2FD",color:"#1976D2",border:"none",borderRadius:8,cursor:"pointer",fontWeight:600,fontSize:12 }}>Edit</button>
                    {uid !== currentUser.uid && <button onClick={() => onDeleteUser(uid, u.name)} style={{ padding:"6px 12px",background:"#FFEBEE",color:"#c0392b",border:"none",borderRadius:8,cursor:"pointer",fontWeight:600,fontSize:12 }}>Del</button>}
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {adminTab === "transactions" && (
        <div>
          {deliveries.map(d => (
            <div key={d.id} style={{ background:"#fff",borderRadius:12,padding:14,marginBottom:10,boxShadow:"0 2px 8px rgba(0,0,0,0.07)" }}>
              {editDelivery === d.id ? (
                <EditDeliveryForm delivery={d} onSave={async (data) => { await onUpdateDelivery(d.id, data); setEditDelivery(null); }} onCancel={() => setEditDelivery(null)} />
              ) : (
                <div>
                  <div style={{ display:"flex",justifyContent:"space-between",alignItems:"center" }}>
                    <div style={{ fontWeight:800,fontSize:12,color:"#c0392b" }}>{d.orderNumber}</div>
                    <StatusBadge status={d.status} />
                  </div>
                  <div style={{ fontSize:13,fontWeight:700,marginTop:4 }}>{d.customerName}</div>
                  <div style={{ fontSize:12,color:"#888" }}>🍽️ {formatPeso(d.foodFee)} · 🏍️ {formatPeso(d.deliveryFee)}</div>
                  <button onClick={() => setEditDelivery(d.id)} style={{ marginTop:8,padding:"6px 14px",background:"#E3F2FD",color:"#1976D2",border:"none",borderRadius:8,cursor:"pointer",fontWeight:600,fontSize:12 }}>✏️ Edit</button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {adminTab === "logs" && (
        <div style={{ background:"#fff",borderRadius:12,padding:14,boxShadow:"0 2px 8px rgba(0,0,0,0.07)" }}>
          {logs.slice(0, 100).map((l, i) => (
            <div key={i} style={{ padding:"8px 0",borderBottom:"1px solid #f5f5f5",fontSize:12 }}>
              <div style={{ fontWeight:700,color:"#333" }}>{l.action} <span style={{ color:"#888",fontWeight:400 }}>by {l.user}</span></div>
              <div style={{ color:"#aaa",marginTop:2 }}>{l.detail} · {fmtDate(l.time)} {fmtTime(l.time)}</div>
            </div>
          ))}
          {logs.length === 0 && <p style={{ color:"#aaa",textAlign:"center" }}>No logs yet</p>}
        </div>
      )}

      {adminTab === "settings" && (
        <div style={{ background:"#fff",borderRadius:12,padding:16,boxShadow:"0 2px 8px rgba(0,0,0,0.07)" }}>
          <h3 style={{ margin:"0 0 14px",fontSize:14,fontWeight:800,color:"#333" }}>⚙️ Settings</h3>
          {[["restaurantName","Restaurant Name"],["defaultFoodFee","Default Food Fee (₱)"],["defaultDeliveryFee","Default Delivery Fee (₱)"]].map(([k,ph]) => (
            <div key={k} style={{ marginBottom:12 }}>
              <label style={{ fontSize:12,fontWeight:600,color:"#666",display:"block",marginBottom:4 }}>{ph}</label>
              <input value={settingsForm[k]||""} onChange={e=>setSettingsForm(s=>({...s,[k]:e.target.value}))}
                style={{ width:"100%",padding:"10px 12px",borderRadius:8,border:"1px solid #ddd",fontSize:14,boxSizing:"border-box",outline:"none" }} />
            </div>
          ))}
          <div style={{ display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:16 }}>
            <span style={{ fontSize:13,fontWeight:600 }}>🔔 Sounds</span>
            <button onClick={() => setSettingsForm(s=>({...s,soundEnabled:!s.soundEnabled}))}
              style={{ padding:"6px 16px",background:settingsForm.soundEnabled?"#4CAF50":"#ccc",color:"#fff",border:"none",borderRadius:20,fontWeight:700,cursor:"pointer" }}>
              {settingsForm.soundEnabled?"ON":"OFF"}
            </button>
          </div>
          <button onClick={() => onSaveSettings(settingsForm)} style={{ width:"100%",padding:"12px",background:"#c0392b",color:"#fff",border:"none",borderRadius:10,fontWeight:700,cursor:"pointer" }}>💾 Save Settings</button>
        </div>
      )}
    </div>
  );
}

// ─── Edit Forms ───────────────────────────────────────────────
function EditUserForm({ user, onSave, onCancel }) {
  const [form, setForm] = useState(user);
  return (
    <div>
      {[["name","Name"],["username","Username"],["password","Password"]].map(([k,ph]) => (
        <input key={k} value={form[k]||""} onChange={e=>setForm(f=>({...f,[k]:e.target.value}))} placeholder={ph}
          style={{ width:"100%",padding:"9px 12px",borderRadius:8,border:"1px solid #ddd",marginBottom:8,fontSize:14,boxSizing:"border-box",outline:"none" }} />
      ))}
      <select value={form.role} onChange={e=>setForm(f=>({...f,role:e.target.value}))}
        style={{ width:"100%",padding:"9px 12px",borderRadius:8,border:"1px solid #ddd",marginBottom:10,fontSize:14,outline:"none",background:"#fff" }}>
        <option value="driver">Driver</option>
        <option value="admin">Admin</option>
      </select>
      <div style={{ display:"flex",gap:8 }}>
        <button onClick={() => onSave(form)} style={{ flex:1,padding:"10px",background:"#c0392b",color:"#fff",border:"none",borderRadius:8,fontWeight:700,cursor:"pointer" }}>Save</button>
        <button onClick={onCancel} style={{ padding:"10px 14px",background:"#f5f5f5",color:"#666",border:"none",borderRadius:8,cursor:"pointer" }}>Cancel</button>
      </div>
    </div>
  );
}

function EditDeliveryForm({ delivery, onSave, onCancel }) {
  const [form, setForm] = useState(delivery);
  return (
    <div>
      {[["customerName","Customer"],["phone","Phone"],["address","Address"],["foodFee","Food Fee"],["deliveryFee","Delivery Fee"],["notes","Notes"]].map(([k,ph]) => (
        <input key={k} value={form[k]||""} onChange={e=>setForm(f=>({...f,[k]:e.target.value}))} placeholder={ph}
          style={{ width:"100%",padding:"9px 12px",borderRadius:8,border:"1px solid #ddd",marginBottom:8,fontSize:14,boxSizing:"border-box",outline:"none" }} />
      ))}
      <select value={form.status} onChange={e=>setForm(f=>({...f,status:e.target.value}))}
        style={{ width:"100%",padding:"9px 12px",borderRadius:8,border:"1px solid #ddd",marginBottom:10,fontSize:14,outline:"none",background:"#fff" }}>
        {Object.entries(STATUS_META).map(([k,v]) => <option key={k} value={k}>{v.label}</option>)}
      </select>
      <div style={{ display:"flex",gap:8 }}>
        <button onClick={() => onSave(form)} style={{ flex:1,padding:"10px",background:"#c0392b",color:"#fff",border:"none",borderRadius:8,fontWeight:700,cursor:"pointer" }}>Save</button>
        <button onClick={onCancel} style={{ padding:"10px 14px",background:"#f5f5f5",color:"#666",border:"none",borderRadius:8,cursor:"pointer" }}>Cancel</button>
      </div>
    </div>
  );
}

// ─── Utility Components ───────────────────────────────────────
function StatusBadge({ status }) {
  const m = STATUS_META[status] || { label:status, bg:"#f5f5f5", fg:"#666", emoji:"?" };
  return <span style={{ background:m.bg, color:m.fg, padding:"4px 10px", borderRadius:20, fontSize:11, fontWeight:700, whiteSpace:"nowrap" }}>{m.emoji} {m.label}</span>;
}
function InfoRow({ label, value, bold }) {
  return (
    <div style={{ display:"flex",justifyContent:"space-between",padding:"6px 0",borderBottom:"1px solid #f5f5f5",fontSize:13 }}>
      <span style={{ color:"#888" }}>{label}</span>
      <span style={{ fontWeight:bold?800:500,color:"#1a1a2e" }}>{value}</span>
    </div>
  );
}
function QuickBtn({ label, color, onClick }) {
  return <button onClick={onClick} style={{ flex:1,padding:"9px 8px",background:color,color:"#fff",border:"none",borderRadius:8,fontWeight:700,cursor:"pointer",fontSize:12 }}>{label}</button>;
}
