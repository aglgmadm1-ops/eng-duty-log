// ============================================================================
// === [獨立設定檔] config.js ===
// 功能說明：獨立存放 Firebase 連線設定、GAS 網址與系統預設常數。
//          (Gemini API Key 集中存放在 Firestore 的 settings/global 內，由後台統一管理)
// ============================================================================
const CONFIG = {
  // 1. Firebase 專案設定
  FIREBASE: {
    apiKey: "AIzaSyCprY95JqGOjn_8Q0-mK7zgYmsKnY10VmU",
    authDomain: "eng-duty-report.firebaseapp.com",
    projectId: "eng-duty-report",
    storageBucket: "eng-duty-report.firebasestorage.app",
    messagingSenderId: "651208612855",
    appId: "1:651208612855:web:dca84060dfc6a9fa76acf2"
  },

  // 2. Google Apps Script (GAS) Web App 部署網址
  GAS_WEB_APP_URL: "https://script.google.com/macros/s/AKfycbyDUACylCcrm7ekrI9VSO04vxO5Qm1W4zN70ySv5uslhTRF85E_OM5Uas5eZmYZdmA/exec",

  // 3. 內部員工信箱網域限制
  COMPANY_EMAIL_DOMAIN: "@taoyuan-airport.com",

  // 4. 歷史資料保留建議天數（半年 = 180 天）
  RETENTION_DAYS: 180,

  // 5. 圓圈數字字元表（① ~ ⑳）
  CIRCLE_NUMBERS: ["①", "②", "③", "④", "⑤", "⑥", "⑦", "⑧", "⑨", "⑩", "⑪", "⑫", "⑬", "⑭", "⑮", "⑯", "⑰", "⑱", "⑲", "⑳"],

  // 6. 預設常用通報單位（管理員可於後台動態增刪覆寫）
  DEFAULT_REPORT_UNITS: ["航務處", "OCC", "T2 OCC", "維護處", "防災中心", "資通處", "燈光值班"],

  // 7. 接班例行檢核預設題目
  DEFAULT_CHECKLIST: [
    { id: "chk_1", label: "確認前一班未完成工項有無重大影響營運或營運受限，後續規劃安排及預計完成期限", hasNote: true, placeholder: "補充說明（選填）" },
    { id: "chk_2", label: "確認航機起降方向、能見度、天候及風向", hasNote: true, placeholder: "例：05L、RVR>8000、晴" },
    { id: "chk_3", label: "值班人員需確認燈光監控系統(含控制權)、電力系統及燈具設施之運轉狀況", hasNote: true, placeholder: "例：TAG Server2(Master)、電力雙迴路供電正常" },
    { id: "chk_4", label: "確認燈光及土木配合飛航公告(NOTAM)遮蔽及阻絕區域及時間(以網站發布公告為準)", hasNote: true, placeholder: "補充說明（選填）" },
    { id: "chk_5", label: "確認當班各燈光及土木廠商已完成每日工具箱會議及危害告知", hasNote: false },
    { id: "chk_6", label: "確認前一班重要交接事項(含鑰匙)及未完成事項：", hasNote: false }
  ],

  // 8. 預設鑰匙點交清單
  DEFAULT_KEYS: [
  { id: "k_1", name: "①外燈區*1隻", status: "OK" },
  { id: "k_2", name: "②外燈區*1隻", status: "OK" },
  { id: "k_3", name: "③05R APP鐵門*1隻", status: "OK" },
  { id: "k_4", name: "④舊變電站*1串(共3隻)", status: "OK" },
  { id: "k_5", name: "⑤D5庫房*1隻", status: "OK" },
  { id: "k_6", name: "⑥新變電站*1串(共7隻)", status: "OK" },
  { id: "k_7", name: "⑦監控室內鑰匙櫃*1隻", status: "OK" },
  { id: "k_8", name: "⑧變電站電腦室*1串(電腦室*4隻+機櫃*1隻)", status: "OK" },
  { id: "k_9", name: "⑨訓練教室*1隻", status: "OK" },
  { id: "k_10", name: "⑩訓練教室交誼廳*1隻", status: "OK" }
  ],

  // 9. 預設常駐重要交接事項
  DEFAULT_HANDOVER_HTML:
    "<div>北登如設影響旅客及營運的事件，應請駐T3北登維護商第1時間暫處理(除非技術上無法處理)</div>" +
    "<div>T3防災中心，新成立電話 03-3061840~3061844，共5支號碼皆可聯繫。</div>" +
    "<div>電車停用巡迴巴士(巡巴)問題可聯繫廠商經理吳先生0931585205。</div>" +
    "<div>有關與航警聯合巡檢作業：每日上午09：15L 航警會主動聯繫DC，並由DC帶領航警前往T3現場，若航警因勤務調整時間或出勤分隊，或有特殊情況，會主動連絡值班席協處。(03 3983516)</div>",

  // 10. 預設當班巡檢紀錄標題括號說明
  DEFAULT_PATROL_SUBTITLE: "(依實作記錄，建議至少加入跑道聯合巡場作巡檢，非每個時段都必須巡檢)"
};
