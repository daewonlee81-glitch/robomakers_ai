// Stub of /app.js for the proto smoke. window.__me sets the student (default: middle school).
export async function requireStudent() { return window.__me || { id: 'stu-1', role: 'student', active: true, grade_group: 'middle' }; }
export async function logout() { window.__loggedOut = true; }
