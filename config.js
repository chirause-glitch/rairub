// ตั้งค่าตรงนี้ไฟล์เดียว (ดู SETUP.md)
window.APP_CONFIG = {
  // OAuth Client ID จาก Google Cloud Console (ประเภท Web application)
  GOOGLE_CLIENT_ID: '877107129185-b02ubt84hkihb40df9emsfrnmcripb9i.apps.googleusercontent.com',
  // ชื่อไฟล์ Google Sheet ที่แอปจะสร้างใน Drive ของผู้ใช้
  SHEET_NAME: 'รายรับรายจ่าย',
  // API key สำหรับหน้าต่างเลือกไฟล์ของ Google (Google Picker) ใช้ตอนเข้าร่วมกระเป๋าส่วนกลาง
  GOOGLE_API_KEY: 'AIzaSyBILhDSBGy9kcubim2o5KKM_T_Ojq74Prw',
  // หมายเลขโปรเจกต์ Google Cloud (ตัวเลขหน้าสุดของ Client ID)
  GOOGLE_APP_ID: '877107129185',
  // ลิงก์ “กรอกข้อมูลล่วงหน้า” ของ Google Form รับฟีดแบ็ก (ช่องข้อความกรอกว่า MSG ช่องเวอร์ชันกรอกว่า VER)
  // ถ้าเว้นว่าง ปุ่มส่งฟีดแบ็กจะไม่แสดง
  FEEDBACK_URL: 'https://docs.google.com/forms/d/e/1FAIpQLScH7kQ1lelcOMo79XZlbsy87cuGk9HKfysX6M6G87fCEhxMzQ/viewform?usp=pp_url&entry.1800117726=MSG'
};
