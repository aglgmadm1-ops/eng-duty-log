// ============================================================================
// === [模組 1] 全域設定與系統常數 (CONFIG) ===
// 功能說明：集中管理 Firebase 金鑰、Google Apps Script 後端網址、公司網域限制、
//          預設檢核清單、預設鑰匙清單、圓圈數字對照表與預設通報單位。
// ============================================================================
const CONFIG = {
  // 1. Firebase 專案設定（請替換為您的 Firebase 專案設定值）
  FIREBASE: {
    apiKey: "AIzaSyCprY95JqGOjn_8Q0-mK7zgYmsKnY10VmU",
	authDomain: "eng-duty-report.firebaseapp.com",
	projectId: "eng-duty-report",
	storageBucket: "eng-duty-report.firebasestorage.app",
	messagingSenderId: "651208612855",
	appId: "1:651208612855:web:dca84060dfc6a9fa76acf2"
  },

  // 2. Google Apps Script (GAS) Web App 部署網址（負責 2FA 寄信與 Word 附件寄送）
  GAS_WEB_APP_URL: "https://script.google.com/macros/s/AKfycbyDUACylCcrm7ekrI9VSO04vxO5Qm1W4zN70ySv5uslhTRF85E_OM5Uas5eZmYZdmA/exec",

  // 3. 內部員工信箱網域限制
  COMPANY_EMAIL_DOMAIN: "@taoyuan-airport.com",

  // 4. 歷史資料保留建議天數
  RETENTION_DAYS: 30,

  // 5. 圓圈數字字元表（① ~ ⑳，供快捷插入與新增鑰匙自動編號）
  CIRCLE_NUMBERS: ["①", "②", "③", "④", "⑤", "⑥", "⑦", "⑧", "⑨", "⑩", "⑪", "⑫", "⑬", "⑭", "⑮", "⑯", "⑰", "⑱", "⑲", "⑳"],

  // 6. 預設常用通報單位（管理員可於後台動態增刪覆寫）
  DEFAULT_REPORT_UNITS: ["航務處", "OCC", "T2 OCC", "維護處", "防災中心", "資通處", "燈光值班"],

  // 7. 接班例行檢核預設題目（支援後續動態增刪修改並延續）
  DEFAULT_CHECKLIST: [
    { id: "chk_1", label: "確認前一班未完成工項有無重大影響營運或營運受限，後續規劃安排及預計完成期限", hasNote: true, placeholder: "補充說明（選填）" },
    { id: "chk_2", label: "確認航機起降方向、能見度、天候及風向", hasNote: true, placeholder: "例：05L、RVR>8000、晴" },
    { id: "chk_3", label: "值班人員需確認燈光監控系統(含控制權)、電力系統及燈具設施之運轉狀況", hasNote: true, placeholder: "例：TAG Server2(Master)、電力雙迴路供電正常" },
    { id: "chk_4", label: "確認燈光及土木配合飛航公告(NOTAM)遮蔽及阻絕區域及時間(以網站發布公告為準)", hasNote: true, placeholder: "補充說明（選填）" },
    { id: "chk_5", label: "確認當班各燈光及土木廠商已完成每日工具箱會議及危害告知", hasNote: false },
    { id: "chk_6", label: "確認前一班重要交接事項(含鑰匙)及未完成事項", hasNote: false }
  ],

  // 8. 預設鑰匙點交清單（支援後續動態增刪修改並延續）
  DEFAULT_KEYS: [
    { id: "k1", name: "①外燈區*2隻", status: "OK" },
    { id: "k2", name: "②05R APP鐵門*1隻", status: "OK" },
    { id: "k3", name: "③舊變電站*1串(共3隻)", status: "OK" },
    { id: "k4", name: "④D5庫房*1隻", status: "OK" },
    { id: "k5", name: "⑤新變電站*1串(共7隻)", status: "OK" },
    { id: "k6", name: "⑥監控室內鑰匙櫃*1隻", status: "OK" },
    { id: "k7", name: "⑧變電站電腦室*1串(電腦室*4隻+機櫃*1隻)", status: "OK" },
    { id: "k8", name: "⑨訓練教室*1隻", status: "OK" },
    { id: "k9", name: "⑩訓練教室交誼廳*1隻", status: "OK" }
  ],

  // 9. 預設常駐重要交接事項（支援簡易富文本 HTML 排版）
  DEFAULT_HANDOVER_HTML:
    "<div>北登如設影響旅客及營運的事件，應請駐T3北登維護商第1時間暫處理(除非技術上無法處理)</div>" +
    "<div>T3防災中心，新成立電話 03-3061840~3061844，共5支號碼皆可聯繫。</div>" +
    "<div>電車停用巡迴巴士(巡巴)問題可聯繫廠商經理吳先生0931585205。</div>" +
    "<div>有關與航警聯合巡檢作業：每日上午09：15L 航警會主動聯繫DC，並由DC帶領航警前往T3現場，若航警因勤務調整時間或出勤分隊，或有特殊情況，會主動連絡值班席協處。(03 3983516)</div>",

  // 10. 預設當班巡檢紀錄標題括號說明
  DEFAULT_PATROL_SUBTITLE: "(依實作記錄，建議至少加入跑道聯合巡場作巡檢，非每個時段都必須巡檢)"
};

// 初始化 Firebase
firebase.initializeApp(CONFIG.FIREBASE);
const auth = firebase.auth();
const db = firebase.firestore();

// ============================================================================
// === [模組 2] 全域狀態管理 ===
// 功能說明：追蹤目前登入使用者資料、2FA 驗證狀態、編輯模式旗標與動態清單。
// ============================================================================
let APP_STATE = {
  currentUser: null,            // Firebase Auth User
  userProfile: null,            // Firestore users 文件 ({ name, dept, role, status, email })
  is2FAVerified: false,         // 是否已通過 4 位數 OTP 驗證
  isEditMode: false,            // 是否處於可編輯狀態
  isChecklistEditing: false,    // 是否開啟檢核項目增刪改模式
  isKeyListEditing: false,      // 是否開啟鑰匙清單增刪改模式
  currentDate: "",              // 格式 YYYY-MM-DD
  currentShift: "日班",          // "日班" 或 "夜班"
  currentLogData: null,         // 當前日誌完整資料物件
  reportUnits: [...CONFIG.DEFAULT_REPORT_UNITS], // 從後台讀取的常用通報單位
  calendarYear: new Date().getFullYear(),
  calendarMonth: new Date().getMonth(),
  selectedBatchIds: new Set()
};

// ============================================================================
// === [模組 3] 工具函式與 UI 輔助 ===
// 功能說明：顯示載入遮罩、民國年轉換、HTML 純文字萃取與圓圈編號推算。
// ============================================================================
function showLoader(text = "系統處理中，請稍候...") {
  document.getElementById("loader-text").innerText = text;
  document.getElementById("global-loader").classList.remove("hidden");
  document.getElementById("global-loader").classList.add("flex");
}

function hideLoader() {
  document.getElementById("global-loader").classList.add("hidden");
  document.getElementById("global-loader").classList.remove("flex");
}

function getTodayStr() {
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function formatROCDate(isoDateStr) {
  if (!isoDateStr) return "";
  const [y, m, d] = isoDateStr.split("-").map(Number);
  const rocYear = y - 1911;
  return `${rocYear}.${String(m).padStart(2, "0")}.${String(d).padStart(2, "0")}`;
}

function getShiftDocId(dateStr, shiftType) {
  const code = shiftType === "日班" ? "D" : "N";
  return `${dateStr}_${code}`;
}

function getPreviousShiftInfo(dateStr, shiftType) {
  if (shiftType === "夜班") {
    return { date: dateStr, shift: "日班" };
  } else {
    const d = new Date(dateStr + "T00:00:00");
    d.setDate(d.getDate() - 1);
    const prevDate = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    return { date: prevDate, shift: "夜班" };
  }
}

// 計算下一個可用的圓圈數字（例如目前最大到 ⑩，下一個回傳 ⑪）
function getNextCircleNumber(keysArray) {
  let maxIndex = -1;
  (keysArray || []).forEach(k => {
    CONFIG.CIRCLE_NUMBERS.forEach((sym, idx) => {
      if (k.name && k.name.includes(sym) && idx > maxIndex) {
        maxIndex = idx;
      }
    });
  });
  const nextIdx = Math.min(maxIndex + 1, CONFIG.CIRCLE_NUMBERS.length - 1);
  return CONFIG.CIRCLE_NUMBERS[nextIdx];
}

// 將富文本 HTML 轉換為乾淨的純文字行陣列（供匯出 Word 使用）
function htmlToPlainLines(html) {
  if (!html) return [];
  const temp = document.createElement("div");
  temp.innerHTML = html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/div>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<\/li>/gi, "\n")
    .replace(/<li[^>]*>/gi, "• ");
  return (temp.textContent || temp.innerText || "")
    .split(/\r?\n/)
    .map(s => s.trim())
    .filter(s => s.length > 0);
}

// ============================================================================
// === [模組 4] 身分驗證、註冊網域規則與 2FA 雙因子驗證 ===
// 功能說明：處理帳號註冊（區分工程處公司信箱與外部監造信箱）、登入、
//          呼叫 GAS 寄送 4 位數 OTP 並完成驗證。
// ============================================================================
function toggleAuthMode(mode) {
  const isLogin = mode === "login";
  document.getElementById("form-login").classList.toggle("hidden", !isLogin);
  document.getElementById("form-register").classList.toggle("hidden", isLogin);
  document.getElementById("tab-login").className = isLogin
    ? "flex-1 py-3 font-bold text-sky-600 border-b-2 border-sky-600 bg-sky-50/50"
    : "flex-1 py-3 font-bold text-slate-500 hover:text-slate-700";
  document.getElementById("tab-register").className = !isLogin
    ? "flex-1 py-3 font-bold text-sky-600 border-b-2 border-sky-600 bg-sky-50/50"
    : "flex-1 py-3 font-bold text-slate-500 hover:text-slate-700";
}

function handleRoleChange() {
  const role = document.getElementById("reg-role").value;
  const emailInput = document.getElementById("reg-email");
  const hint = document.getElementById("reg-email-hint");
  if (role === "staff") {
    emailInput.placeholder = "name@taoyuan-airport.com";
    hint.innerText = "工程處同仁請務必使用 @taoyuan-airport.com 公司信箱註冊。";
  } else {
    emailInput.placeholder = "supervisor@example.com";
    hint.innerText = "監造單位可使用外部公司或個人信箱，送出後由工程處管理員審核開通。";
  }
}

async function handleRegister(e) {
  e.preventDefault();
  const role = document.getElementById("reg-role").value;
  const email = document.getElementById("reg-email").value.trim().toLowerCase();
  const dept = document.getElementById("reg-dept").value.trim();
  const name = document.getElementById("reg-name").value.trim();
  const password = document.getElementById("reg-password").value;

  if (role === "staff" && !email.endsWith(CONFIG.COMPANY_EMAIL_DOMAIN)) {
    alert(`工程處人員註冊必須使用 ${CONFIG.COMPANY_EMAIL_DOMAIN} 信箱！`);
    return;
  }

  const pwdRegex = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{8,}$/;
  if (!pwdRegex.test(password)) {
    alert("密碼強度不足！請設定至少 8 碼，且包含「大寫英文、小寫英文及數字」。");
    return;
  }

  showLoader("正在建立帳號與檢查審核設定...");
  try {
    let initialStatus = "pending";
    if (role === "staff" && email.endsWith(CONFIG.COMPANY_EMAIL_DOMAIN)) {
      const sysSnap = await db.collection("settings").doc("global").get();
      if (sysSnap.exists && sysSnap.data().autoApproveStaff === true) {
        initialStatus = "approved";
      }
    }

    const cred = await auth.createUserWithEmailAndPassword(email, password);
    await db.collection("users").doc(cred.user.uid).set({
      uid: cred.user.uid,
      email: email,
      name: name,
      dept: dept,
      role: role,
      status: initialStatus,
      createdAt: firebase.firestore.FieldValue.serverTimestamp()
    });

    await auth.signOut();
    hideLoader();

    if (initialStatus === "approved") {
      alert("註冊成功！系統目前開放工程處同仁免審核，請直接登入並進行信箱雙因子驗證。");
    } else {
      alert("註冊申請已送出！請通知工程處管理員進行帳號審核，審核通過後即可登入。");
    }
    toggleAuthMode("login");
  } catch (err) {
    hideLoader();
    alert("註冊失敗：" + err.message);
  }
}

async function handleLogin(e) {
  e.preventDefault();
  const email = document.getElementById("login-email").value.trim().toLowerCase();
  const password = document.getElementById("login-password").value;

  showLoader("驗證帳號密碼與審核狀態...");
  try {
    const cred = await auth.signInWithEmailAndPassword(email, password);
    const userDoc = await db.collection("users").doc(cred.user.uid).get();

    if (!userDoc.exists) {
      await auth.signOut();
      hideLoader();
      alert("找不到使用者權限資料，請聯繫系統管理員。");
      return;
    }

    const profile = userDoc.data();
    if (profile.status !== "approved") {
      await auth.signOut();
      hideLoader();
      alert(profile.status === "pending" ? "您的帳號尚在等待管理員審核中，請稍候。" : "您的帳號申請未通過或已被停權。");
      return;
    }

    APP_STATE.currentUser = cred.user;
    APP_STATE.userProfile = profile;
    APP_STATE.is2FAVerified = false;

    await sendOTPToUser(email);

    hideLoader();
    document.getElementById("view-auth").classList.add("hidden");
    document.getElementById("otp-target-email").innerText = email;
    document.getElementById("view-2fa").classList.remove("hidden");
  } catch (err) {
    hideLoader();
    alert("登入失敗：" + err.message);
  }
}

async function sendOTPToUser(email) {
  const res = await fetch(CONFIG.GAS_WEB_APP_URL, {
    method: "POST",
    body: JSON.stringify({ action: "send_otp", email: email })
  });
  const data = await res.json();
  if (!data.success) {
    throw new Error(data.message || "無法寄送雙因子驗證碼");
  }
}

async function resendOTP() {
  if (!APP_STATE.currentUser) return;
  showLoader("重新寄送 4 位數驗證碼...");
  try {
    await sendOTPToUser(APP_STATE.currentUser.email);
    hideLoader();
    alert("新的 4 位數驗證碼已寄出，請至信箱查收（5 分鐘內有效）。");
  } catch (err) {
    hideLoader();
    alert(err.message);
  }
}

async function handleVerifyOTP(e) {
  e.preventDefault();
  const code = document.getElementById("otp-input").value.trim();
  showLoader("正在核對動態驗證碼...");
  try {
    const res = await fetch(CONFIG.GAS_WEB_APP_URL, {
      method: "POST",
      body: JSON.stringify({
        action: "verify_otp",
        email: APP_STATE.currentUser.email,
        otp: code
      })
    });
    const data = await res.json();
    hideLoader();

    if (!data.success) {
      alert("驗證失敗：" + (data.message || "驗證碼錯誤或已過期"));
      return;
    }

    APP_STATE.is2FAVerified = true;
    document.getElementById("view-2fa").classList.add("hidden");
    await initAuthenticatedWorkspace();
  } catch (err) {
    hideLoader();
    alert("驗證過程發生錯誤：" + err.message);
  }
}

async function handleLogout() {
  await auth.signOut();
  location.reload();
}

// ============================================================================
// === [模組 5] 登入後工作區初始化與權限路由 ===
// 功能說明：載入全域設定（含常用通報單位）、初始化圓圈數字快捷按鈕、依角色分流畫面。
// ============================================================================
async function initAuthenticatedWorkspace() {
  const p = APP_STATE.userProfile;
  const navPanel = document.getElementById("nav-user-panel");
  navPanel.classList.remove("hidden");
  navPanel.classList.add("flex");

  const roleLabel = p.role === "admin" ? "管理員" : (p.role === "supervisor" ? "監造單位" : "值班人員");
  document.getElementById("nav-user-badge").innerText = `${p.dept}｜${p.name} (${roleLabel})`;

  // 載入後台設定（常用通報單位清單）
  await loadGlobalReportUnits();
  renderCircleNumberToolbar();

  const today = getTodayStr();
  document.getElementById("select-shift-date").value = today;
  document.getElementById("sup-date").value = today;
  APP_STATE.currentDate = today;

  if (p.role === "supervisor") {
    document.getElementById("btn-nav-log").classList.add("hidden");
    document.getElementById("btn-nav-history").classList.add("hidden");
    switchMainTab("supervisor");
  } else {
    if (p.role === "admin") {
      document.getElementById("btn-nav-admin").classList.remove("hidden");
    }
    switchMainTab("log");
    await viewCurrentReadonly();
  }
}

// 載入後台設定的常用通報單位清單
async function loadGlobalReportUnits() {
  try {
    const sysSnap = await db.collection("settings").doc("global").get();
    if (sysSnap.exists && Array.isArray(sysSnap.data().reportUnits) && sysSnap.data().reportUnits.length > 0) {
      APP_STATE.reportUnits = sysSnap.data().reportUnits;
    } else {
      APP_STATE.reportUnits = [...CONFIG.DEFAULT_REPORT_UNITS];
    }
  } catch (e) {
    APP_STATE.reportUnits = [...CONFIG.DEFAULT_REPORT_UNITS];
  }
  renderReportUnitDropdown();
}

function renderReportUnitDropdown() {
  const sel = document.getElementById("evt-unit-select");
  if (!sel) return;
  sel.innerHTML = "";
  APP_STATE.reportUnits.forEach(u => {
    const opt = document.createElement("option");
    opt.value = u;
    opt.innerText = u;
    sel.appendChild(opt);
  });
  const customOpt = document.createElement("option");
  customOpt.value = "CUSTOM";
  customOpt.innerText = "其他（手動輸入）";
  sel.appendChild(customOpt);
}

// 渲染圓圈數字快捷插入按鈕（① ~ ⑳）
function renderCircleNumberToolbar() {
  const bar = document.getElementById("circle-num-toolbar");
  if (!bar) return;
  bar.innerHTML = "";
  CONFIG.CIRCLE_NUMBERS.forEach(sym => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.innerText = sym;
    btn.className = "px-1.5 py-0.5 text-xs bg-white hover:bg-amber-100 border border-slate-300 rounded font-bold text-slate-700 transition";
    btn.onclick = () => insertCircleSymbolToRemark(sym);
    bar.appendChild(btn);
  });
}

function insertCircleSymbolToRemark(sym) {
  const input = document.getElementById("key-remark");
  if (input.disabled) return;
  const start = input.selectionStart || input.value.length;
  const end = input.selectionEnd || input.value.length;
  const text = input.value;
  input.value = text.substring(0, start) + sym + text.substring(end);
  input.focus();
  input.setSelectionRange(start + sym.length, start + sym.length);
  APP_STATE.currentLogData.keyRemark = input.value;
  updatePageCapacity();
}

function switchMainTab(tabName) {
  const sections = ["shift-selector-bar", "view-log-editor", "view-supervisor", "view-history", "view-admin"];
  sections.forEach(id => document.getElementById(id).classList.add("hidden"));

  document.querySelectorAll(".nav-tab-btn").forEach(btn => {
    btn.classList.remove("bg-sky-600");
    btn.classList.add("bg-slate-700");
  });

  if (tabName === "log") {
    document.getElementById("shift-selector-bar").classList.remove("hidden");
    document.getElementById("view-log-editor").classList.remove("hidden");
    document.getElementById("btn-nav-log").classList.replace("bg-slate-700", "bg-sky-600");
  } else if (tabName === "supervisor") {
    document.getElementById("view-supervisor").classList.remove("hidden");
    document.getElementById("btn-nav-supervisor").classList.replace("bg-slate-700", "bg-sky-600");
    loadSupervisorForm();
  } else if (tabName === "history") {
    document.getElementById("view-history").classList.remove("hidden");
    document.getElementById("btn-nav-history").classList.replace("bg-slate-700", "bg-sky-600");
    renderHistoryCalendar();
  } else if (tabName === "admin") {
    document.getElementById("view-admin").classList.remove("hidden");
    loadAdminDashboard();
  }
}

// ============================================================================
// === [模組 6] 值班日誌資料載入、前班自動繼承與模式切換 ===
// 功能說明：管理唯讀與編輯模式切換，新建班別時自動抓取前一班的檢核項目、
//          鑰匙清單、常駐交接事項與「未結案」臨時通報事件。
// ============================================================================
async function viewCurrentReadonly() {
  const dateVal = document.getElementById("select-shift-date").value || getTodayStr();
  const shiftVal = document.getElementById("select-shift-type").value || "日班";
  APP_STATE.isEditMode = false;
  await loadShiftLog(dateVal, shiftVal, false);
}

async function enterEditShiftMode() {
  const dateVal = document.getElementById("select-shift-date").value;
  const shiftVal = document.getElementById("select-shift-type").value;
  if (!dateVal || !shiftVal) {
    alert("請先選擇「值班日期」與「值班班別」！例如：日班 或 夜班。");
    return;
  }
  APP_STATE.isEditMode = true;
  await loadShiftLog(dateVal, shiftVal, true);
}

async function loadShiftLog(dateStr, shiftType, enableEdit) {
  APP_STATE.currentDate = dateStr;
  APP_STATE.currentShift = shiftType;
  APP_STATE.isChecklistEditing = false;
  APP_STATE.isKeyListEditing = false;
  const docId = getShiftDocId(dateStr, shiftType);

  showLoader(`正在載入 ${formatROCDate(dateStr)} ${shiftType} 日誌...`);
  try {
    const docSnap = await db.collection("duty_logs").doc(docId).get();
    const supSnap = await db.collection("supervisor_reports").doc(docId).get();

    if (docSnap.exists) {
      APP_STATE.currentLogData = docSnap.data();
      // 向下相容舊資料結構補齊
      if (!APP_STATE.currentLogData.patrolSubtitle) {
        APP_STATE.currentLogData.patrolSubtitle = CONFIG.DEFAULT_PATROL_SUBTITLE;
      }
      if (!APP_STATE.currentLogData.handoverHtml && APP_STATE.currentLogData.handoverNotes) {
        APP_STATE.currentLogData.handoverHtml = APP_STATE.currentLogData.handoverNotes
          .split(/\r?\n/).map(l => `<div>${escapeHtml(l)}</div>`).join("");
      }
    } else {
      APP_STATE.currentLogData = await buildNewLogFromPrevious(dateStr, shiftType);
    }

    if (supSnap.exists) {
      const supData = supSnap.data();
      APP_STATE.currentLogData.supervisorReport = {
        civil: supData.civil || APP_STATE.currentLogData.supervisorReport.civil,
        power: supData.power || APP_STATE.currentLogData.supervisorReport.power,
        lastEditedBy: supData.lastEditedBy || "",
        lastEditedAt: supData.lastEditedAt || ""
      };
    }

    renderLogEditorUI(enableEdit);
    hideLoader();
  } catch (err) {
    hideLoader();
    alert("載入日誌失敗：" + err.message);
  }
}

async function buildNewLogFromPrevious(dateStr, shiftType) {
  const prev = getPreviousShiftInfo(dateStr, shiftType);
  const prevDocId = getShiftDocId(prev.date, prev.shift);
  const prevSnap = await db.collection("duty_logs").doc(prevDocId).get();

  let inheritedChecklist = CONFIG.DEFAULT_CHECKLIST.map(c => ({
    id: c.id,
    label: c.label,
    hasNote: c.hasNote,
    placeholder: c.placeholder || "補充說明（選填）",
    checked: true,
    note: ""
  }));
  let inheritedKeys = JSON.parse(JSON.stringify(CONFIG.DEFAULT_KEYS));
  let inheritedKeyRemark = "";
  let inheritedHandoverHtml = CONFIG.DEFAULT_HANDOVER_HTML;
  let inheritedPatrolSubtitle = CONFIG.DEFAULT_PATROL_SUBTITLE;
  let inheritedOpenEvents = [];

  if (prevSnap.exists) {
    const pData = prevSnap.data();
    // 繼承前一班動態修改後的檢核項目文字與勾選狀態
    if (pData.checklist && Array.isArray(pData.checklist)) {
      inheritedChecklist = pData.checklist.map((item, idx) => {
        const fallbackMeta = CONFIG.DEFAULT_CHECKLIST[idx] || {};
        return {
          id: item.id || `chk_${Date.now()}_${idx}`,
          label: item.label || fallbackMeta.label || "",
          hasNote: item.hasNote !== undefined ? item.hasNote : (fallbackMeta.hasNote || false),
          placeholder: item.placeholder || fallbackMeta.placeholder || "補充說明（選填）",
          checked: item.checked !== undefined ? item.checked : true,
          note: item.note || ""
        };
      });
    }
    if (pData.keys && Array.isArray(pData.keys)) {
      inheritedKeys = JSON.parse(JSON.stringify(pData.keys));
    }
    if (pData.keyRemark) inheritedKeyRemark = pData.keyRemark;
    if (pData.handoverHtml) {
      inheritedHandoverHtml = pData.handoverHtml;
    } else if (pData.handoverNotes) {
      inheritedHandoverHtml = pData.handoverNotes.split(/\r?\n/).map(l => `<div>${escapeHtml(l)}</div>`).join("");
    }
    if (pData.patrolSubtitle) inheritedPatrolSubtitle = pData.patrolSubtitle;

    // 僅自動帶入前一班「未結案」事件並加上 (續前班)；前一班「已結案」不帶入
    if (pData.events && Array.isArray(pData.events.open)) {
      inheritedOpenEvents = pData.events.open.map(evt => {
        const text = evt.text.startsWith("(續前班)") ? evt.text : `(續前班)${evt.text}`;
        return { id: "evt_" + Date.now() + Math.random().toString(36).slice(2, 6), text };
      });
    }
  }

  const timeSlots = shiftType === "日班"
    ? ["0830~1230", "1230~1630", "1630~2030"]
    : ["2030~0030", "0030~0430", "0430~0830"];

  return {
    date: dateStr,
    shift: shiftType,
    checklist: inheritedChecklist,
    keys: inheritedKeys,
    keyRemark: inheritedKeyRemark,
    handoverHtml: inheritedHandoverHtml,
    patrolSubtitle: inheritedPatrolSubtitle,
    patrol: timeSlots.map(slot => ({
      timeSlot: slot,
      rwy05L: false,
      rwy05R: false,
      taxiway: "",
      other: "",
      result: "正常"
    })),
    patrolAbnormalNote: "無",
    supervisorReport: {
      civil: "",
      power: "",
      lastEditedBy: "",
      lastEditedAt: ""
    },
    events: {
      closed: [],
      open: inheritedOpenEvents
    }
  };
}

async function loadPreviousShiftData() {
  if (!confirm("確定要重新從前一班帶入「檢核項目、鑰匙清單、常駐交接事項與未結案事件」嗎？這將覆蓋目前尚未儲存的上述欄位。")) return;
  showLoader("正在讀取前一班資料...");
  const freshData = await buildNewLogFromPrevious(APP_STATE.currentDate, APP_STATE.currentShift);
  APP_STATE.currentLogData.checklist = freshData.checklist;
  APP_STATE.currentLogData.keys = freshData.keys;
  APP_STATE.currentLogData.keyRemark = freshData.keyRemark;
  APP_STATE.currentLogData.handoverHtml = freshData.handoverHtml;
  APP_STATE.currentLogData.patrolSubtitle = freshData.patrolSubtitle;
  APP_STATE.currentLogData.events.open = freshData.events.open;
  renderLogEditorUI(true);
  hideLoader();
}

// ============================================================================
// === [模組 7] 日誌五大區塊渲染與互動邏輯 ===
// 功能說明：渲染可編輯檢核表、動態鑰匙點交表格（✓ / ✗ 與自動圓圈編號）、
//          富文本常駐交接事項、可編輯說明之巡檢時段、監造回報與臨時通報事件。
// ============================================================================
function renderLogEditorUI(enableEdit) {
  const data = APP_STATE.currentLogData;
  document.getElementById("log-document-title").innerText =
    `桃園國際機場公司工程處值班日誌 (${formatROCDate(data.date)} ${data.shift})`;

  const modeBadge = document.getElementById("mode-indicator");
  if (enableEdit) {
    modeBadge.className = "px-3 py-1 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800";
    modeBadge.innerText = `編輯模式：${formatROCDate(data.date)} ${data.shift}`;
    document.getElementById("btn-save-log").classList.remove("hidden");
    document.querySelectorAll(".edit-only-btn").forEach(el => el.classList.remove("hidden"));
  } else {
    modeBadge.className = "px-3 py-1 rounded-full text-xs font-bold bg-amber-100 text-amber-800";
    modeBadge.innerText = "唯讀瀏覽模式（請按「進入填報」以修改內容）";
    document.getElementById("btn-save-log").classList.add("hidden");
    document.querySelectorAll(".edit-only-btn").forEach(el => el.classList.add("hidden"));
    document.getElementById("chk-add-bar").classList.add("hidden");
    document.getElementById("key-add-bar").classList.add("hidden");
    document.getElementById("patrol-subtitle-edit-bar").classList.add("hidden");
  }

  // 1. 渲染可動態編輯的接班例行檢核項目
  renderChecklistItems(enableEdit);

  // 2. 渲染可動態編輯的鑰匙點交表格
  renderKeysGrid(enableEdit);
  const keyRemarkInput = document.getElementById("key-remark");
  keyRemarkInput.value = data.keyRemark || "";
  keyRemarkInput.disabled = !enableEdit;
  keyRemarkInput.oninput = (e) => { data.keyRemark = e.target.value; updatePageCapacity(); };

  // 3. 渲染常駐交接事項（富文本編輯器，預設鎖定防誤觸）
  const handoverEl = document.getElementById("handover-editor");
  handoverEl.innerHTML = data.handoverHtml || CONFIG.DEFAULT_HANDOVER_HTML;
  handoverEl.contentEditable = "false";
  handoverEl.classList.add("bg-slate-100");
  document.getElementById("handover-toolbar").classList.add("hidden");
  document.getElementById("btn-unlock-handover").innerHTML = '<i class="fa-solid fa-lock mr-1"></i>解鎖編輯常駐事項';

  // 4. 渲染當班巡檢紀錄與標題括號說明
  const subText = data.patrolSubtitle || CONFIG.DEFAULT_PATROL_SUBTITLE;
  document.getElementById("patrol-subtitle-display").innerText = subText;
  document.getElementById("patrol-subtitle-input").value = subText;

  const patrolContainer = document.getElementById("patrol-rows-container");
  patrolContainer.innerHTML = "";
  data.patrol.forEach((slotObj, idx) => {
    const card = document.createElement("div");
    card.className = "p-3 rounded-lg border border-slate-200 bg-slate-50 grid grid-cols-1 lg:grid-cols-12 gap-3 items-center";
    card.innerHTML = `
      <div class="lg:col-span-2 font-mono font-bold text-sm text-slate-800 bg-white px-3 py-1.5 rounded border text-center">
        ${slotObj.timeSlot}
      </div>
      <div class="lg:col-span-7 flex flex-wrap items-center gap-3 text-sm">
        <label class="inline-flex items-center gap-1.5 cursor-pointer">
          <input type="checkbox" ${slotObj.rwy05L ? "checked" : ""} ${!enableEdit ? "disabled" : ""}
            onchange="APP_STATE.currentLogData.patrol[${idx}].rwy05L = this.checked" class="w-4 h-4" />
          <span>跑道 05L/23R</span>
        </label>
        <label class="inline-flex items-center gap-1.5 cursor-pointer">
          <input type="checkbox" ${slotObj.rwy05R ? "checked" : ""} ${!enableEdit ? "disabled" : ""}
            onchange="APP_STATE.currentLogData.patrol[${idx}].rwy05R = this.checked" class="w-4 h-4" />
          <span>跑道 05R/23L</span>
        </label>
        <input type="text" value="${escapeHtml(slotObj.taxiway || "")}" ${!enableEdit ? "disabled" : ""}
          placeholder="滑行道（選填）"
          oninput="APP_STATE.currentLogData.patrol[${idx}].taxiway = this.value"
          class="w-32 px-2 py-1 text-xs border rounded bg-white" />
        <input type="text" value="${escapeHtml(slotObj.other || "")}" ${!enableEdit ? "disabled" : ""}
          placeholder="其他區域（如燈光監控系統）"
          oninput="APP_STATE.currentLogData.patrol[${idx}].other = this.value"
          class="w-44 px-2 py-1 text-xs border rounded bg-white" />
      </div>
      <div class="lg:col-span-3 flex items-center justify-end gap-2">
        <button type="button" ${!enableEdit ? "disabled" : ""}
          onclick="setPatrolResult(${idx}, '正常')"
          class="px-3 py-1 rounded text-xs font-bold border ${slotObj.result === '正常' ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-white text-slate-600'}">
          正常
        </button>
        <button type="button" ${!enableEdit ? "disabled" : ""}
          onclick="setPatrolResult(${idx}, '異常')"
          class="px-3 py-1 rounded text-xs font-bold border ${slotObj.result === '異常' ? 'bg-rose-600 text-white border-rose-600' : 'bg-white text-slate-600'}">
          異常
        </button>
      </div>
    `;
    patrolContainer.appendChild(card);
  });

  const abnormalInput = document.getElementById("patrol-abnormal-note");
  abnormalInput.value = data.patrolAbnormalNote || "無";
  abnormalInput.disabled = !enableEdit;
  abnormalInput.oninput = (e) => { data.patrolAbnormalNote = e.target.value; };

  // 5. 渲染空側監造回報
  const civilArea = document.getElementById("report-civil");
  const powerArea = document.getElementById("report-power");
  civilArea.value = data.supervisorReport?.civil || "";
  powerArea.value = data.supervisorReport?.power || "";
  civilArea.disabled = !enableEdit;
  powerArea.disabled = !enableEdit;

  civilArea.oninput = (e) => {
    data.supervisorReport.civil = e.target.value;
    data.supervisorReport.lastEditedBy = `值班人員：${APP_STATE.userProfile.name}`;
    data.supervisorReport.lastEditedAt = new Date().toLocaleString("zh-TW");
    updatePageCapacity();
  };
  powerArea.oninput = (e) => {
    data.supervisorReport.power = e.target.value;
    data.supervisorReport.lastEditedBy = `值班人員：${APP_STATE.userProfile.name}`;
    data.supervisorReport.lastEditedAt = new Date().toLocaleString("zh-TW");
    updatePageCapacity();
  };

  const syncMeta = document.getElementById("supervisor-sync-meta");
  syncMeta.innerText = data.supervisorReport?.lastEditedBy
    ? `最後編修：${data.supervisorReport.lastEditedBy} (${data.supervisorReport.lastEditedAt})`
    : "尚未有同步編修紀錄";

  // 6. 渲染臨時通報事件（已結案 / 未結案）
  renderIncidentEvents(enableEdit);
  updatePageCapacity();
}

// --- 檢核項目動態增刪改 ---
function renderChecklistItems(enableEdit) {
  const chkContainer = document.getElementById("checklist-container");
  chkContainer.innerHTML = "";
  const list = APP_STATE.currentLogData.checklist || [];

  list.forEach((item, idx) => {
    const row = document.createElement("div");
    row.className = "flex flex-col sm:flex-row sm:items-center gap-2 bg-white p-2.5 rounded border border-slate-200";

    if (APP_STATE.isChecklistEditing && enableEdit) {
      row.innerHTML = `
        <input type="text" value="${escapeHtml(item.label)}"
          onchange="APP_STATE.currentLogData.checklist[${idx}].label = this.value"
          class="flex-1 px-2.5 py-1 text-sm border rounded bg-amber-50/40 font-medium" />
        <label class="inline-flex items-center gap-1 text-xs text-slate-600 whitespace-nowrap">
          <input type="checkbox" ${item.hasNote ? "checked" : ""}
            onchange="APP_STATE.currentLogData.checklist[${idx}].hasNote = this.checked" class="w-3.5 h-3.5" />
          <span>補充欄</span>
        </label>
        <button type="button" onclick="removeChecklistItem(${idx})" class="text-rose-600 hover:text-rose-800 px-2 py-1 text-xs font-bold" title="刪除此檢核項">
          <i class="fa-solid fa-trash-can"></i> 刪除
        </button>
      `;
    } else {
      row.innerHTML = `
        <label class="flex items-start gap-2 text-sm font-medium text-slate-800 flex-1 cursor-pointer">
          <input type="checkbox" ${item.checked ? "checked" : ""} ${!enableEdit ? "disabled" : ""}
            onchange="APP_STATE.currentLogData.checklist[${idx}].checked = this.checked"
            class="mt-1 w-4 h-4 text-sky-600 rounded" />
          <span>${escapeHtml(item.label)}</span>
        </label>
        ${item.hasNote ? `
          <input type="text" value="${escapeHtml(item.note || "")}" ${!enableEdit ? "disabled" : ""}
            placeholder="${escapeHtml(item.placeholder || "補充說明（選填）")}"
            oninput="APP_STATE.currentLogData.checklist[${idx}].note = this.value; updatePageCapacity();"
            class="sm:w-72 px-2.5 py-1 text-xs border rounded bg-slate-50" />
        ` : ""}
      `;
    }
    chkContainer.appendChild(row);
  });
}

function toggleChecklistEditMode() {
  APP_STATE.isChecklistEditing = !APP_STATE.isChecklistEditing;
  document.getElementById("chk-add-bar").classList.toggle("hidden", !APP_STATE.isChecklistEditing);
  const btn = document.getElementById("btn-toggle-chk-edit");
  btn.innerHTML = APP_STATE.isChecklistEditing
    ? '<i class="fa-solid fa-check mr-1"></i>完成檢核項目編輯'
    : '<i class="fa-solid fa-pen-to-square mr-1"></i>編輯檢核項目（增刪改）';
  renderChecklistItems(true);
}

function addChecklistItem() {
  const input = document.getElementById("new-chk-label");
  const label = input.value.trim();
  if (!label) return;
  const hasNote = document.getElementById("new-chk-hasnote").checked;
  APP_STATE.currentLogData.checklist.push({
    id: "chk_" + Date.now(),
    label: label,
    hasNote: hasNote,
    placeholder: "補充說明（選填）",
    checked: true,
    note: ""
  });
  input.value = "";
  renderChecklistItems(true);
  updatePageCapacity();
}

function removeChecklistItem(idx) {
  if (!confirm("確定要刪除此項接班例行檢核嗎？")) return;
  APP_STATE.currentLogData.checklist.splice(idx, 1);
  renderChecklistItems(true);
  updatePageCapacity();
}

// --- 鑰匙清單動態渲染與增刪改邏輯（使用通用 ✓ 與 ✗，並自動加上圓圈編號） ---
function renderKeysGrid(enableEdit) {
  const grid = document.getElementById("keys-grid");
  grid.innerHTML = "";
  const keys = APP_STATE.currentLogData.keys || [];

  // 更新新增列的下一個圓圈編號預覽
  const nextSymEl = document.getElementById("next-key-circle-preview");
  if (nextSymEl) nextSymEl.innerText = getNextCircleNumber(keys);

  keys.forEach((k, idx) => {
    const isOk = k.status === "OK";
    const card = document.createElement("div");
    card.className = `p-2.5 rounded-lg border flex items-center justify-between gap-2 ${isOk ? "bg-white border-slate-200" : "bg-rose-50 border-rose-300"}`;

    if (APP_STATE.isKeyListEditing && enableEdit) {
      card.innerHTML = `
        <input type="text" value="${escapeHtml(k.name)}"
          onchange="APP_STATE.currentLogData.keys[${idx}].name = this.value"
          class="flex-1 px-2 py-1 text-xs border rounded bg-white font-medium" />
        <button type="button" onclick="removeKeyItem(${idx})" class="text-rose-600 hover:text-rose-800 px-1.5" title="刪除此鑰匙">
          <i class="fa-solid fa-trash-can"></i>
        </button>
      `;
    } else {
      card.innerHTML = `
        <span class="text-xs font-semibold text-slate-800 leading-snug">${escapeHtml(k.name)}</span>
        <button type="button" ${!enableEdit ? "disabled" : ""}
          onclick="toggleKeyStatus(${idx})"
          class="shrink-0 w-9 h-8 rounded font-extrabold text-base border transition ${
            isOk
              ? "bg-emerald-50 text-emerald-700 border-emerald-300 hover:bg-emerald-100"
              : "bg-rose-600 text-white border-rose-600"
          }">
          ${isOk ? "✓" : "✗"}
        </button>
      `;
    }
    grid.appendChild(card);
  });
}

function toggleKeyStatus(idx) {
  const item = APP_STATE.currentLogData.keys[idx];
  item.status = item.status === "OK" ? "MISSING" : "OK";
  if (item.status === "MISSING") {
    document.getElementById("key-remark").focus();
  }
  renderKeysGrid(true);
}

function toggleKeyListEditMode() {
  APP_STATE.isKeyListEditing = !APP_STATE.isKeyListEditing;
  document.getElementById("key-add-bar").classList.toggle("hidden", !APP_STATE.isKeyListEditing);
  const btn = document.getElementById("btn-toggle-key-edit");
  btn.innerHTML = APP_STATE.isKeyListEditing
    ? '<i class="fa-solid fa-check mr-1"></i>完成鑰匙清單編輯'
    : '<i class="fa-solid fa-pen mr-1"></i>編輯鑰匙清單（增刪項目）';
  renderKeysGrid(true);
}

function addKeyItem() {
  const input = document.getElementById("new-key-name");
  let rawName = input.value.trim();
  if (!rawName) return;

  // 若使用者未自行輸入圓圈編號，自動補上下一個圓圈編號
  const hasCircle = CONFIG.CIRCLE_NUMBERS.some(sym => rawName.startsWith(sym));
  if (!hasCircle) {
    const autoSym = getNextCircleNumber(APP_STATE.currentLogData.keys);
    rawName = `${autoSym}${rawName}`;
  }

  APP_STATE.currentLogData.keys.push({
    id: "k_" + Date.now(),
    name: rawName,
    status: "OK"
  });
  input.value = "";
  renderKeysGrid(true);
  updatePageCapacity();
}

function removeKeyItem(idx) {
  if (!confirm(`確定要刪除「${APP_STATE.currentLogData.keys[idx].name}」嗎？`)) return;
  APP_STATE.currentLogData.keys.splice(idx, 1);
  renderKeysGrid(true);
  updatePageCapacity();
}

// --- 常駐重要交接事項（簡易富文本編輯器控制） ---
function toggleHandoverEdit() {
  const el = document.getElementById("handover-editor");
  const toolbar = document.getElementById("handover-toolbar");
  const isLocked = el.contentEditable !== "true";

  el.contentEditable = isLocked ? "true" : "false";
  el.classList.toggle("bg-slate-100", !isLocked);
  toolbar.classList.toggle("hidden", !isLocked);

  document.getElementById("btn-unlock-handover").innerHTML = isLocked
    ? '<i class="fa-solid fa-lock-open mr-1"></i>鎖定常駐事項'
    : '<i class="fa-solid fa-lock mr-1"></i>解鎖編輯常駐事項';
  if (isLocked) el.focus();
}

function execRichCmd(command, value = null) {
  document.execCommand(command, false, value);
  syncHandoverContent();
}

function syncHandoverContent() {
  const el = document.getElementById("handover-editor");
  APP_STATE.currentLogData.handoverHtml = el.innerHTML;
  updatePageCapacity();
}

// --- 當班巡檢標題括號文字編輯 ---
function togglePatrolSubtitleEdit() {
  const bar = document.getElementById("patrol-subtitle-edit-bar");
  bar.classList.toggle("hidden");
}

function updatePatrolSubtitle(val) {
  APP_STATE.currentLogData.patrolSubtitle = val;
  document.getElementById("patrol-subtitle-display").innerText = val;
}

function setPatrolResult(idx, res) {
  APP_STATE.currentLogData.patrol[idx].result = res;
  renderLogEditorUI(true);
}

// 一鍵自動整理監造回報排版
function cleanReportText(raw) {
  if (!raw) return "";
  return raw
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(line => line.length > 0)
    .map(line => line.replace(/^(\d+)\s*[\.、\)]\s*/, "$1. "))
    .join("\n");
}

function autoFormatReport(type) {
  const el = document.getElementById(type === "civil" ? "report-civil" : "report-power");
  el.value = cleanReportText(el.value);
  APP_STATE.currentLogData.supervisorReport[type] = el.value;
  updatePageCapacity();
}

// 臨時通報事件新增與狀態流轉
function toggleCustomUnit() {
  const val = document.getElementById("evt-unit-select").value;
  document.getElementById("evt-unit-custom-wrap").classList.toggle("hidden", val !== "CUSTOM");
}

function addIncidentEvent() {
  const datePart = document.getElementById("evt-date").value.trim();
  const timeRaw = document.getElementById("evt-time").value.trim().replace(/L$/i, "");
  const unitSel = document.getElementById("evt-unit-select").value;
  const unitPart = unitSel === "CUSTOM" ? document.getElementById("evt-unit-custom").value.trim() : unitSel;
  const descPart = document.getElementById("evt-desc").value.trim();
  const statusPart = document.getElementById("evt-status").value.trim();
  const category = document.getElementById("evt-category").value;

  if (!datePart || !timeRaw || !unitPart || !descPart) {
    alert("請完整填寫日期、時間、通報單位與通報事項！");
    return;
  }

  const timeWithL = `${timeRaw}L`;
  const sentence = `${datePart} ${timeWithL}，${unitPart}通報，${descPart}${statusPart ? "，" + statusPart : ""}。`;

  APP_STATE.currentLogData.events[category].push({
    id: "evt_" + Date.now(),
    text: sentence
  });

  document.getElementById("evt-desc").value = "";
  document.getElementById("evt-status").value = "";
  renderIncidentEvents(true);
  updatePageCapacity();
}

function renderIncidentEvents(enableEdit) {
  const closedList = document.getElementById("events-closed-list");
  const openList = document.getElementById("events-open-list");
  closedList.innerHTML = "";
  openList.innerHTML = "";

  const closedArr = APP_STATE.currentLogData.events.closed || [];
  const openArr = APP_STATE.currentLogData.events.open || [];

  if (closedArr.length === 0) closedList.innerHTML = `<p class="text-xs text-slate-400">無已結案事件</p>`;
  closedArr.forEach((evt, idx) => {
    const row = document.createElement("div");
    row.className = "flex items-start gap-2 bg-emerald-50/60 border border-emerald-200 p-2 rounded-lg";
    row.innerHTML = `
      <span class="text-xs font-bold text-emerald-700 mt-1.5">${idx + 1}.</span>
      <textarea rows="2" ${!enableEdit ? "disabled" : ""}
        oninput="APP_STATE.currentLogData.events.closed[${idx}].text = this.value; updatePageCapacity();"
        class="flex-1 text-sm p-1.5 border rounded bg-white">${escapeHtml(evt.text)}</textarea>
      ${enableEdit ? `
        <button type="button" onclick="deleteEvent('closed', ${idx})" class="text-rose-500 hover:text-rose-700 p-1.5" title="刪除">
          <i class="fa-solid fa-trash"></i>
        </button>
      ` : ""}
    `;
    closedList.appendChild(row);
  });

  if (openArr.length === 0) openList.innerHTML = `<p class="text-xs text-slate-400">無未結案事件</p>`;
  openArr.forEach((evt, idx) => {
    const row = document.createElement("div");
    row.className = "flex flex-col sm:flex-row sm:items-start gap-2 bg-rose-50/50 border border-rose-200 p-2 rounded-lg";
    row.innerHTML = `
      <div class="flex items-start gap-2 flex-1">
        <span class="text-xs font-bold text-rose-700 mt-1.5">${idx + 1}.</span>
        <textarea rows="2" ${!enableEdit ? "disabled" : ""}
          oninput="APP_STATE.currentLogData.events.open[${idx}].text = this.value; updatePageCapacity();"
          class="flex-1 text-sm p-1.5 border rounded bg-white">${escapeHtml(evt.text)}</textarea>
      </div>
      ${enableEdit ? `
        <div class="flex sm:flex-col gap-1.5 justify-end">
          <button type="button" onclick="moveEventToClosed(${idx})" class="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded whitespace-nowrap">
            <i class="fa-solid fa-check mr-1"></i>移至已結案
          </button>
          <button type="button" onclick="deleteEvent('open', ${idx})" class="px-2.5 py-1 bg-slate-200 hover:bg-rose-600 hover:text-white text-slate-700 text-xs rounded">
            刪除
          </button>
        </div>
      ` : ""}
    `;
    openList.appendChild(row);
  });
}

function moveEventToClosed(idx) {
  const [item] = APP_STATE.currentLogData.events.open.splice(idx, 1);
  item.text = item.text.replace(/^\(續前班\)\s*/, "");
  APP_STATE.currentLogData.events.closed.push(item);
  renderIncidentEvents(true);
  updatePageCapacity();
}

function deleteEvent(category, idx) {
  if (!confirm("確定刪除此筆通報紀錄？")) return;
  APP_STATE.currentLogData.events[category].splice(idx, 1);
  renderIncidentEvents(true);
  updatePageCapacity();
}

// ============================================================================
// === [模組 8] 儲存值班日誌與監造回報雙向同步 ===
// 功能說明：儲存值班日誌至 Firestore，並同步更新回 supervisor_reports 集合。
// ============================================================================
async function saveDutyLog() {
  if (!APP_STATE.isEditMode) return;
  const data = APP_STATE.currentLogData;
  const docId = getShiftDocId(data.date, data.shift);

  showLoader("正在儲存值班日誌並同步監造回報...");
  try {
    data.updatedAt = firebase.firestore.FieldValue.serverTimestamp();
    data.updatedBy = APP_STATE.userProfile.name;

    await db.collection("duty_logs").doc(docId).set(data);

    await db.collection("supervisor_reports").doc(docId).set({
      date: data.date,
      shift: data.shift,
      civil: data.supervisorReport.civil || "",
      power: data.supervisorReport.power || "",
      lastEditedBy: data.supervisorReport.lastEditedBy || `值班人員：${APP_STATE.userProfile.name}`,
      lastEditedAt: data.supervisorReport.lastEditedAt || new Date().toLocaleString("zh-TW")
    }, { merge: true });

    hideLoader();
    alert("值班日誌已成功儲存！");
  } catch (err) {
    hideLoader();
    alert("儲存失敗：" + err.message);
  }
}

async function loadSupervisorForm() {
  const dateVal = document.getElementById("sup-date").value || getTodayStr();
  const shiftVal = document.getElementById("sup-shift").value || "日班";
  const docId = getShiftDocId(dateVal, shiftVal);

  showLoader("載入監造回報資料...");
  try {
    const snap = await db.collection("supervisor_reports").doc(docId).get();
    if (snap.exists) {
      const d = snap.data();
      document.getElementById("sup-civil-text").value = d.civil || "";
      document.getElementById("sup-power-text").value = d.power || "";
      document.getElementById("sup-last-edited").innerText =
        `最後編修人員：${d.lastEditedBy || "未知"} ｜ 時間：${d.lastEditedAt || ""}`;
    } else {
      document.getElementById("sup-civil-text").value = "";
      document.getElementById("sup-power-text").value = "";
      document.getElementById("sup-last-edited").innerText = "最後編修狀態：本班尚未有監造回報紀錄";
    }
    hideLoader();
  } catch (err) {
    hideLoader();
    alert("讀取失敗：" + err.message);
  }
}

function autoFormatSupervisorField(field) {
  const el = document.getElementById(field === "civil" ? "sup-civil-text" : "sup-power-text");
  el.value = cleanReportText(el.value);
}

async function saveSupervisorReport() {
  const dateVal = document.getElementById("sup-date").value;
  const shiftVal = document.getElementById("sup-shift").value;
  const civilText = document.getElementById("sup-civil-text").value.trim();
  const powerText = document.getElementById("sup-power-text").value.trim();
  const docId = getShiftDocId(dateVal, shiftVal);

  const editorLabel = `監造單位(${APP_STATE.userProfile.dept})：${APP_STATE.userProfile.name}`;
  const timeLabel = new Date().toLocaleString("zh-TW");

  showLoader("正在儲存監造回報並同步至值班日誌...");
  try {
    const payload = {
      date: dateVal,
      shift: shiftVal,
      civil: civilText,
      power: powerText,
      lastEditedBy: editorLabel,
      lastEditedAt: timeLabel
    };

    await db.collection("supervisor_reports").doc(docId).set(payload, { merge: true });

    const logRef = db.collection("duty_logs").doc(docId);
    const logSnap = await logRef.get();
    if (logSnap.exists) {
      await logRef.update({
        "supervisorReport.civil": civilText,
        "supervisorReport.power": powerText,
        "supervisorReport.lastEditedBy": editorLabel,
        "supervisorReport.lastEditedAt": timeLabel
      });
    }

    document.getElementById("sup-last-edited").innerText = `最後編修人員：${editorLabel} ｜ 時間：${timeLabel}`;
    hideLoader();
    alert("監造回報已成功送出並同步！");
  } catch (err) {
    hideLoader();
    alert("送出失敗：" + err.message);
  }
}

// ============================================================================
// === [模組 9] A4 雙面列印頁數估算與 Word (.docx) 匯出 / 寄信 ===
// 功能說明：使用 docx.js 動態生成標準 Word 文件，採用通用 ✓ / ✗ 符號避免方塊亂碼，
//          並包含可編輯之巡檢括號說明與富文本交接事項排版。
// ============================================================================
function updatePageCapacity() {
  if (!APP_STATE.currentLogData) return;
  const d = APP_STATE.currentLogData;
  const handoverPlain = htmlToPlainLines(d.handoverHtml).join("\n");
  const totalChars =
    handoverPlain.length +
    (d.supervisorReport?.civil || "").length +
    (d.supervisorReport?.power || "").length +
    d.events.closed.reduce((acc, e) => acc + e.text.length, 0) +
    d.events.open.reduce((acc, e) => acc + e.text.length, 0);

  const estPages = Math.max(1.0, (totalChars / 1150) + 0.75);
  const pct = Math.min(100, Math.round((estPages / 2.0) * 100));

  const bar = document.getElementById("page-capacity-bar");
  const txt = document.getElementById("page-capacity-text");
  bar.style.width = `${pct}%`;

  if (estPages <= 1.85) {
    bar.className = "bg-emerald-500 h-full transition-all duration-300";
    txt.className = "font-mono font-bold text-emerald-700";
    txt.innerText = `約 ${estPages.toFixed(1)} 頁（A4雙面安全）`;
  } else if (estPages <= 2.05) {
    bar.className = "bg-amber-500 h-full transition-all duration-300";
    txt.className = "font-mono font-bold text-amber-700";
    txt.innerText = `約 ${estPages.toFixed(1)} 頁（接近雙面滿版）`;
  } else {
    bar.className = "bg-rose-600 h-full transition-all duration-300";
    txt.className = "font-mono font-bold text-rose-700";
    txt.innerText = `約 ${estPages.toFixed(1)} 頁（可能超出第2頁，建議精簡）`;
  }
}

function buildDocxDocument(logData) {
  const { Document, Paragraph, TextRun, Table, TableRow, TableCell, WidthType, AlignmentType } = window.docx;

  const fontStyle = { font: "Microsoft JhengHei", size: 18 };
  const boldTitleStyle = { font: "Microsoft JhengHei", size: 22, bold: true };
  const sectionHeaderStyle = { font: "Microsoft JhengHei", size: 19, bold: true };

  const makePara = (text, options = {}) => new Paragraph({
    spacing: { before: 20, after: 20, line: 240 },
    ...options,
    children: [new TextRun({ text: String(text || ""), ...fontStyle, ...(options.run || {}) })]
  });

  // 動態建立鑰匙點交表格（使用標準 ✓ 與 ✗ 符號）
  const keyRows = [];
  const keys = logData.keys || [];
  for (let i = 0; i < keys.length; i += 4) {
    const cells = [];
    for (let j = 0; j < 4; j++) {
      const k = keys[i + j];
      cells.push(new TableCell({
        width: { size: 19, type: WidthType.PERCENTAGE },
        children: [makePara(k ? k.name : "")]
      }));
      cells.push(new TableCell({
        width: { size: 6, type: WidthType.PERCENTAGE },
        children: [makePara(k ? (k.status === "OK" ? "✓" : "✗") : "", {
          alignment: AlignmentType.CENTER,
          run: { bold: true }
        })]
      }));
    }
    keyRows.push(new TableRow({ children: cells }));
  }

  // 當班巡檢表格
  const patrolRows = [
    new TableRow({
      children: [
        new TableCell({ width: { size: 20, type: WidthType.PERCENTAGE }, children: [makePara("巡檢時間", { run: { bold: true } })] }),
        new TableCell({ width: { size: 65, type: WidthType.PERCENTAGE }, children: [makePara("巡檢區域", { run: { bold: true } })] }),
        new TableCell({ width: { size: 15, type: WidthType.PERCENTAGE }, children: [makePara("巡檢結果", { run: { bold: true } })] })
      ]
    }),
    ...logData.patrol.map(p => {
      const areaText = `跑道：${p.rwy05L ? "■05L/23R" : "□05L/23R"}  ${p.rwy05R ? "■05R/23L" : "□05R/23L"} ｜ 滑行道：${p.taxiway || "無"} ｜ 其他：${p.other || "無"}`;
      return new TableRow({
        children: [
          new TableCell({ children: [makePara(p.timeSlot)] }),
          new TableCell({ children: [makePara(areaText)] }),
          new TableCell({ children: [makePara(p.result, { alignment: AlignmentType.CENTER })] })
        ]
      });
    })
  ];

  // 檢核項目段落（使用動態編輯後的標題）
  const checklistParas = (logData.checklist || []).map((item) => {
    const box = item.checked ? "■" : "□";
    const noteStr = item.note ? `  【${item.note}】` : "";
    return makePara(`${box} ${item.label}${noteStr}`);
  });

  // 常駐交接事項段落
  const handoverLines = htmlToPlainLines(logData.handoverHtml);
  const handoverParas = handoverLines.map(line => makePara(line));

  // 臨時通報事件段落
  const closedParas = (logData.events.closed.length ? logData.events.closed : [{ text: "無" }])
    .map((e, i) => makePara(logData.events.closed.length ? `${i + 1}. ${e.text}` : "無"));
  const openParas = (logData.events.open.length ? logData.events.open : [{ text: "無" }])
    .map((e, i) => makePara(logData.events.open.length ? `${i + 1}. ${e.text}` : "無"));

  const patrolSub = logData.patrolSubtitle || CONFIG.DEFAULT_PATROL_SUBTITLE;

  const doc = new Document({
    sections: [{
      properties: {
        page: {
          margin: { top: 720, right: 720, bottom: 720, left: 720 }
        }
      },
      children: [
        makePara(`桃園國際機場公司工程處值班日誌 (${formatROCDate(logData.date)}${logData.shift})`, {
          alignment: AlignmentType.CENTER,
          run: boldTitleStyle
        }),
        makePara("接班例行檢核：", { run: sectionHeaderStyle }),
        ...checklistParas,
        new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows: keyRows }),
        makePara(`✓：數量正確。✗：數量有缺，請於備註說明 ｜ 備註：${logData.keyRemark || "無"}`),
        ...handoverParas,

        makePara(`當班巡檢紀錄${patrolSub}：`, { run: sectionHeaderStyle, spacing: { before: 80, after: 20 } }),
        new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows: patrolRows }),
        makePara(`異常說明：${logData.patrolAbnormalNote || "無"}`),

        makePara("空側監造單位例行回報：(每日0730L及1930L，土木3號及動力10號回報)", { run: sectionHeaderStyle, spacing: { before: 80, after: 20 } }),
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          rows: [
            new TableRow({
              children: [
                new TableCell({ width: { size: 15, type: WidthType.PERCENTAGE }, children: [makePara("土木3號", { run: { bold: true } })] }),
                new TableCell({
                  width: { size: 85, type: WidthType.PERCENTAGE },
                  children: (logData.supervisorReport?.civil || "無").split(/\r?\n/).map(l => makePara(l))
                })
              ]
            }),
            new TableRow({
              children: [
                new TableCell({ children: [makePara("動力10號", { run: { bold: true } })] }),
                new TableCell({
                  children: (logData.supervisorReport?.power || "無").split(/\r?\n/).map(l => makePara(l))
                })
              ]
            })
          ]
        }),

        makePara("臨時通報事件：(含系統告警、各單位通報、臨時發佈NOTAM、配合飛測等)", { run: sectionHeaderStyle, spacing: { before: 80, after: 20 } }),
        makePara("已結案：", { run: { bold: true } }),
        ...closedParas,
        makePara("未結案：", { run: { bold: true } }),
        ...openParas,

        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          rows: [
            new TableRow({
              children: [
                new TableCell({ width: { size: 50, type: WidthType.PERCENTAGE }, children: [makePara("值班人員："), makePara("")] }),
                new TableCell({ width: { size: 50, type: WidthType.PERCENTAGE }, children: [makePara("接班人員："), makePara("")] })
              ]
            })
          ]
        }),
        makePara("(雙面列印)", { alignment: AlignmentType.RIGHT })
      ]
    }]
  });

  return doc;
}

async function exportSingleWord(mode) {
  if (!APP_STATE.currentLogData) return;
  const d = APP_STATE.currentLogData;
  const rocCompact = formatROCDate(d.date).replace(/\./g, "");
  const fileName = `${rocCompact}_工程處值班日誌(${d.shift}).docx`;

  showLoader(mode === "email" ? "正在產生 Word 並透過公司信箱寄出..." : "正在產生 Word 檔案...");
  try {
    const doc = buildDocxDocument(d);
    const blob = await window.docx.Packer.toBlob(doc);

    if (mode === "download") {
      saveAs(blob, fileName);
      hideLoader();
    } else if (mode === "email") {
      const base64Data = await blobToBase64(blob);
      const res = await fetch(CONFIG.GAS_WEB_APP_URL, {
        method: "POST",
        body: JSON.stringify({
          action: "send_word_email",
          toEmail: APP_STATE.currentUser.email,
          fileName: fileName,
          fileBase64: base64Data,
          subject: `【工程處值班日誌】${formatROCDate(d.date)} ${d.shift}`
        })
      });
      const result = await res.json();
      hideLoader();
      if (result.success) {
        alert(`已成功將「${fileName}」寄送至您的信箱：${APP_STATE.currentUser.email}`);
      } else {
        throw new Error(result.message || "寄信失敗");
      }
    }
  } catch (err) {
    hideLoader();
    alert("匯出作業失敗：" + err.message);
  }
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result.split(",")[1]);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

// ============================================================================
// === [模組 10] 歷史月曆檢視與多筆批次匯出 ===
// 功能說明：以月曆呈現每日「日班」「夜班」按鈕，支援單筆載入檢視或勾選多筆匯出。
// ============================================================================
async function renderHistoryCalendar() {
  const year = APP_STATE.calendarYear;
  const month = APP_STATE.calendarMonth;
  document.getElementById("calendar-month-label").innerText = `${year} 年 ${month + 1} 月`;

  const firstDay = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();

  const startStr = `${year}-${String(month + 1).padStart(2, "0")}-01`;
  const endStr = `${year}-${String(month + 1).padStart(2, "0")}-${String(daysInMonth).padStart(2, "0")}`;

  showLoader("讀取歷史日誌月曆...");
  const existingIds = new Set();
  try {
    const snap = await db.collection("duty_logs")
      .where("date", ">=", startStr)
      .where("date", "<=", endStr)
      .get();
    snap.forEach(doc => existingIds.add(doc.id));
  } catch (e) {
    console.error(e);
  }
  hideLoader();

  const grid = document.getElementById("calendar-grid");
  grid.innerHTML = "";

  for (let i = 0; i < firstDay; i++) {
    grid.innerHTML += `<div class="calendar-cell bg-slate-50 rounded border border-slate-100"></div>`;
  }

  for (let day = 1; day <= daysInMonth; day++) {
    const dateStr = `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    const dayId = `${dateStr}_D`;
    const nightId = `${dateStr}_N`;
    const hasDay = existingIds.has(dayId);
    const hasNight = existingIds.has(nightId);

    const cell = document.createElement("div");
    cell.className = "calendar-cell bg-white rounded-lg border border-slate-200 p-1.5 flex flex-col justify-between";
    cell.innerHTML = `
      <div class="text-xs font-bold text-slate-700">${day}</div>
      <div class="space-y-1 mt-1">
        <div class="flex items-center gap-1">
          <input type="checkbox" ${!hasDay ? "disabled" : ""} ${APP_STATE.selectedBatchIds.has(dayId) ? "checked" : ""}
            onchange="toggleBatchId('${dayId}', this.checked)" class="w-3.5 h-3.5" />
          <button type="button" onclick="openHistoryShift('${dateStr}', '日班')"
            class="flex-1 text-[11px] py-0.5 px-1 rounded font-medium truncate ${hasDay ? "bg-sky-100 text-sky-800 hover:bg-sky-200" : "bg-slate-100 text-slate-400"}">
            日班
          </button>
        </div>
        <div class="flex items-center gap-1">
          <input type="checkbox" ${!hasNight ? "disabled" : ""} ${APP_STATE.selectedBatchIds.has(nightId) ? "checked" : ""}
            onchange="toggleBatchId('${nightId}', this.checked)" class="w-3.5 h-3.5" />
          <button type="button" onclick="openHistoryShift('${dateStr}', '夜班')"
            class="flex-1 text-[11px] py-0.5 px-1 rounded font-medium truncate ${hasNight ? "bg-indigo-100 text-indigo-800 hover:bg-indigo-200" : "bg-slate-100 text-slate-400"}">
            夜班
          </button>
        </div>
      </div>
    `;
    grid.appendChild(cell);
  }
}

function changeCalendarMonth(delta) {
  APP_STATE.calendarMonth += delta;
  if (APP_STATE.calendarMonth < 0) {
    APP_STATE.calendarMonth = 11;
    APP_STATE.calendarYear--;
  } else if (APP_STATE.calendarMonth > 11) {
    APP_STATE.calendarMonth = 0;
    APP_STATE.calendarYear++;
  }
  renderHistoryCalendar();
}

function toggleBatchId(docId, checked) {
  if (checked) APP_STATE.selectedBatchIds.add(docId);
  else APP_STATE.selectedBatchIds.delete(docId);
  document.getElementById("batch-count").innerText = APP_STATE.selectedBatchIds.size;
}

async function openHistoryShift(dateStr, shiftType) {
  document.getElementById("select-shift-date").value = dateStr;
  document.getElementById("select-shift-type").value = shiftType;
  switchMainTab("log");
  await viewCurrentReadonly();
}

async function batchExportSelected() {
  if (APP_STATE.selectedBatchIds.size === 0) {
    alert("請先在月曆中勾選至少一筆已存檔的班別！");
    return;
  }
  showLoader(`正在批次產生 ${APP_STATE.selectedBatchIds.size} 份 Word 文件...`);
  try {
    for (const docId of APP_STATE.selectedBatchIds) {
      const snap = await db.collection("duty_logs").doc(docId).get();
      if (snap.exists) {
        const d = snap.data();
        const doc = buildDocxDocument(d);
        const blob = await window.docx.Packer.toBlob(doc);
        const rocCompact = formatROCDate(d.date).replace(/\./g, "");
        saveAs(blob, `${rocCompact}_工程處值班日誌(${d.shift}).docx`);
      }
    }
    hideLoader();
  } catch (err) {
    hideLoader();
    alert("批次匯出失敗：" + err.message);
  }
}

// ============================================================================
// === [模組 11] 管理員後台控制（含常用通報單位設定） ===
// 功能說明：審核註冊人員、控制臨時免審核開關、指派管理員與管理常用通報單位清單。
// ============================================================================
async function loadAdminDashboard() {
  showLoader("讀取使用者清單與系統設定...");
  try {
    const sysSnap = await db.collection("settings").doc("global").get();
    document.getElementById("toggle-auto-approve").checked =
      sysSnap.exists && sysSnap.data().autoApproveStaff === true;

    if (sysSnap.exists && Array.isArray(sysSnap.data().reportUnits) && sysSnap.data().reportUnits.length > 0) {
      APP_STATE.reportUnits = sysSnap.data().reportUnits;
    }
    renderAdminUnitsList();

    const usersSnap = await db.collection("users").orderBy("createdAt", "desc").get();
    const tbody = document.getElementById("admin-users-tbody");
    tbody.innerHTML = "";

    usersSnap.forEach(doc => {
      const u = doc.data();
      const statusBadge = u.status === "approved"
        ? `<span class="px-2 py-0.5 rounded-full text-xs bg-emerald-100 text-emerald-800 font-bold">已通過</span>`
        : (u.status === "pending"
          ? `<span class="px-2 py-0.5 rounded-full text-xs bg-amber-100 text-amber-800 font-bold">待審核</span>`
          : `<span class="px-2 py-0.5 rounded-full text-xs bg-rose-100 text-rose-800 font-bold">已拒絕</span>`);

      const roleName = u.role === "admin" ? "管理員" : (u.role === "supervisor" ? "監造單位" : "工程處人員");

      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td class="p-3 font-bold">${escapeHtml(u.name)}</td>
        <td class="p-3">${escapeHtml(u.dept)}</td>
        <td class="p-3 font-mono text-xs">${escapeHtml(u.email)}</td>
        <td class="p-3">${roleName}</td>
        <td class="p-3">${statusBadge}</td>
        <td class="p-3 space-x-1.5">
          ${u.status !== "approved" ? `<button onclick="adminUpdateUser('${u.uid}', {status:'approved'})" class="px-2.5 py-1 bg-emerald-600 text-white text-xs rounded hover:bg-emerald-700">核准</button>` : ""}
          ${u.status === "pending" ? `<button onclick="adminUpdateUser('${u.uid}', {status:'rejected'})" class="px-2.5 py-1 bg-rose-600 text-white text-xs rounded hover:bg-rose-700">拒絕</button>` : ""}
          ${u.role === "staff" && u.status === "approved" ? `<button onclick="adminUpdateUser('${u.uid}', {role:'admin'})" class="px-2.5 py-1 bg-amber-600 text-white text-xs rounded hover:bg-amber-700">設為管理員</button>` : ""}
          ${u.role === "admin" && u.uid !== APP_STATE.currentUser.uid ? `<button onclick="adminUpdateUser('${u.uid}', {role:'staff'})" class="px-2.5 py-1 bg-slate-500 text-white text-xs rounded hover:bg-slate-600">解除管理員</button>` : ""}
        </td>
      `;
      tbody.appendChild(tr);
    });
    hideLoader();
  } catch (err) {
    hideLoader();
    alert("載入管理後台失敗：" + err.message);
  }
}

function renderAdminUnitsList() {
  const container = document.getElementById("admin-units-list");
  if (!container) return;
  container.innerHTML = "";
  APP_STATE.reportUnits.forEach((unit, idx) => {
    const tag = document.createElement("span");
    tag.className = "inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-white border border-slate-300 text-slate-700 shadow-sm";
    tag.innerHTML = `
      <span>${escapeHtml(unit)}</span>
      <button type="button" onclick="adminRemoveReportUnit(${idx})" class="text-rose-500 hover:text-rose-700" title="移除此單位">
        <i class="fa-solid fa-xmark"></i>
      </button>
    `;
    container.appendChild(tag);
  });
}

async function adminAddReportUnit() {
  const input = document.getElementById("admin-new-unit-input");
  const val = input.value.trim();
  if (!val) return;
  if (APP_STATE.reportUnits.includes(val)) {
    alert("此通報單位已存在清單中！");
    return;
  }
  APP_STATE.reportUnits.push(val);
  input.value = "";
  await saveReportUnitsToFirestore();
}

async function adminRemoveReportUnit(idx) {
  if (!confirm(`確定要移除「${APP_STATE.reportUnits[idx]}」嗎？`)) return;
  APP_STATE.reportUnits.splice(idx, 1);
  await saveReportUnitsToFirestore();
}

async function saveReportUnitsToFirestore() {
  showLoader("更新常用通報單位清單...");
  try {
    await db.collection("settings").doc("global").set({ reportUnits: APP_STATE.reportUnits }, { merge: true });
    renderAdminUnitsList();
    renderReportUnitDropdown();
    hideLoader();
  } catch (err) {
    hideLoader();
    alert("更新失敗：" + err.message);
  }
}

async function updateAutoApproveSetting() {
  const checked = document.getElementById("toggle-auto-approve").checked;
  await db.collection("settings").doc("global").set({ autoApproveStaff: checked }, { merge: true });
}

async function adminUpdateUser(uid, updates) {
  showLoader("更新使用者權限...");
  await db.collection("users").doc(uid).update(updates);
  await loadAdminDashboard();
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
