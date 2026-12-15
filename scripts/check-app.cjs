const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const webDir = path.join(root, 'www');
const androidAssets = path.join(root, 'android', 'app', 'src', 'main', 'assets', 'public');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

function collectFiles(directory, prefix = '') {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const relative = path.posix.join(prefix, entry.name);
    const absolute = path.join(directory, entry.name);
    return entry.isDirectory() ? collectFiles(absolute, relative) : [relative];
  }).sort();
}

const capacitor = JSON.parse(read('capacitor.config.json'));
assert.equal(capacitor.appId, 'com.mkschool.mobile', 'Capacitor appId must match Android');
assert.equal(capacitor.webDir, 'www', 'Capacitor webDir must point to www');

const manifest = read('android/app/src/main/AndroidManifest.xml');
assert.match(manifest, /android:allowBackup="false"/, 'Android app data backup must stay disabled');
assert.match(manifest, /android:dataExtractionRules="@xml\/data_extraction_rules"/);
assert.match(manifest, /android:fullBackupContent="@xml\/full_backup_rules"/);
assert.match(manifest, /<uses-permission android:name="android.permission.INTERNET"\s*\/>/);
const backupRules = read('android/app/src/main/res/xml/data_extraction_rules.xml');
for (const domain of ['root', 'file', 'database', 'sharedpref', 'external', 'device_root', 'device_file', 'device_database', 'device_sharedpref']) {
  assert.equal((backupRules.match(new RegExp(`<exclude domain="${domain}" path="\\." \\/>`,'g')) || []).length, 2,
    `both Android backup modes must exclude ${domain}`);
}
const legacyBackupRules = read('android/app/src/main/res/xml/full_backup_rules.xml');
for (const domain of ['root', 'file', 'database', 'sharedpref', 'external', 'device_root', 'device_file', 'device_database', 'device_sharedpref']) {
  assert.equal((legacyBackupRules.match(new RegExp(`<exclude domain="${domain}" path="\\." \\/>`,'g')) || []).length, 1,
    `legacy Android backup rules must exclude ${domain}`);
}

const mainActivity = read('android/app/src/main/java/com/mkschool/mobile/MainActivity.java');
assert.match(mainActivity, /FLAG_SECURE/, 'Android window must keep FLAG_SECURE to block screen capture of paid content');

const html = fs.readFileSync(path.join(webDir, 'index.html'), 'utf8');
assert.match(html, /assets\/js\/10-ai-assistant-bubble\.js/, 'student AI bubble must be loaded');
assert.ok(fs.existsSync(path.join(webDir, 'assets', 'js', '10-ai-assistant-bubble.js')));

const sourceFiles = collectFiles(webDir);
const bundledFiles = collectFiles(androidAssets);
const bundledFileSet = new Set(bundledFiles);

const frontendScripts = sourceFiles
  .filter((relative) => relative.startsWith('assets/js/') && relative.endsWith('.js'))
  .map((relative) => fs.readFileSync(path.join(webDir, relative), 'utf8'))
  .join('\n');
const backendSource = read('video_engine_backend/src/main.ts');
const teacherRemovalMigration = read('video_engine_backend/migrations/0020_remove_teacher_accounts.sql');
const courseAdminUI = read('www/assets/js/04-mk-school.js');
const platformUI = read('www/assets/js/07-platform-library.js');
const adminControlUI = read('www/assets/js/08-admin-control.js');
const secureEvents = read('www/assets/js/09-secure-events.js');
assert.match(html, /data-mk-click="mkTogglePassword\('loginPass'\)"/, 'login must provide an accessible show-password control');
assert.match(html, /fonts\.googleapis\.com\/css2\?family=Tajawal/, 'login page must load the Tajawal webfont');
assert.match(html, /class="mk-password-wrap"/, 'password field must keep the show/hide control inside a dedicated wrapper');
assert.equal(capacitor.server?.url, 'https://mk-school-api.onrender.com', 'Android WebView must load the live school origin so login cookies are first-party');
assert.match(frontendScripts, /function mkSaveExamGameSettings\(/, 'admin must be able to save age-group exam game settings');
assert.match(frontendScripts, /function mkExamGameForGrade\(/, 'exam games must follow the student age group');
assert.match(frontendScripts, /window\.mkVideoQuality=function/, 'video quality selector must change HLS playback quality');
const adminTabs = platformUI.match(/admin:\[\[(.*?)\]\],\s*teacher:/s)?.[1] || '';
assert.ok(adminTabs, 'admin platform tabs must be explicitly defined');
assert.doesNotMatch(adminTabs, /\['(?:attendance|schedule|reports|complaints|certificates|notifications|teacher|classes)'/, 'removed school-specific sections must not return to admin navigation');
assert.doesNotMatch(platformUI, /window\.mkPlatformTab='notifications'/, 'notifications must open from the top bell instead of becoming a platform section');
assert.match(platformUI, /mkAdminCourseEnrollmentDialog\(\)/, 'admin must have quick access to student course enrollment controls');
assert.match(adminControlUI, /mkAdminGrantVideoViews/, 'admin must be able to grant additional student video views');
assert.match(adminControlUI, /mkAdminReprocessVideo/, 'admin must be able to retry video processing');
assert.match(secureEvents, /"mkAdminCourseEnrollmentSave"/, 'admin course enrollment actions must be registered with secure event delegation');
assert.match(secureEvents, /"mkAdminGrantVideoViews"/, 'admin video view grants must be registered with secure event delegation');
assert.match(backendSource, /app\.post\('\/api\/v1\/admin\/courses\/enrollment'/, 'course enrollment changes must be enforced by the backend');
assert.match(backendSource, /app\.post\('\/api\/v1\/admin\/video\/grant-views'/, 'extra video views must be granted by the backend');
assert.match(backendSource, /delete copy\.adminEnrollmentGrants/, 'private administrator grants must not be exposed to students or parents');
assert.doesNotMatch(frontendScripts, /teacherClasses\(|saveClassTeachers|removeFromClass/, 'classroom system actions must stay removed');
assert.match(frontendScripts, /window\.mkRenderCourseMarket=window\.pages\.courses;/, 'the enhanced course market must remain available');
assert.match(frontendScripts, /window\.mkFilterCourseSubject=function/, 'the course market must retain its subject filter');
assert.equal((courseAdminUI.match(/id="mkCourseSearch"/g) || []).length, 1, 'the course catalog must have a single unified search field');
assert.doesNotMatch(courseAdminUI, /mkCourseSearchInline/, 'duplicate course search field must stay removed');
assert.doesNotMatch(html, /mkPlatformTopSearch/, 'global duplicate course search must stay removed');
assert.doesNotMatch(frontendScripts, /mk-platform-top-search|mkPlatformTopSearch/, 'obsolete topbar course search must stay removed');
assert.match(courseAdminUI, /data-subject="\$\{esc\(c\.subject\|\|''\)\}"/, 'course cards must expose their subject to the catalog filters');
assert.match(courseAdminUI, /\(!subject\|\|card\.dataset\.subject===subject\)/, 'the catalog subject filter must affect visible results');
assert.doesNotMatch(courseAdminUI, /cards\|\|'<div class="empty"[^']*لا توجد دورات منشورة حاليًا/, 'the course catalog must render only one empty state');
assert.match(courseAdminUI, /id="coInstructor" maxlength="120" required/, 'course creation must require an instructor name');
assert.match(platformUI, /platformTabsByRole\.parent=platformTabsByRole\.parent\.filter\(item=>item\[0\]!=='courses'\)/, 'parent navigation must not expose course browsing');
assert.match(backendSource, /app\.get\('\/api\/v1\/platform\/student\/streak'/, 'learning streak must be served from the authenticated backend');
assert.match(backendSource, /student_learning_activity_days\(student_id,activity_date\)/, 'streak activity must be server-recorded');
assert.match(frontendScripts, /delete platformTabsByRole\.teacher;/, 'the platform must not expose teacher navigation');
assert.match(backendSource, /const ALLOWED_ROLES = new Set\(\['student', 'admin', 'parent'\]\)/, 'the API must reject retired teacher accounts');
assert.match(teacherRemovalMigration, /DELETE FROM video_users WHERE role = 'teacher'/, 'deployment migration must remove retired teacher accounts');
assert.match(backendSource, /app\.get\('\/api\/v1\/videos\/:video_id\/playlist\/:variant'/, 'backend must serve protected HLS quality playlists');
const frontendApiPaths = new Set([...frontendScripts.matchAll(/[\x27\x22\x60](\/api\/v1\/[^\x27\x22\x60\s]*)[\x27\x22\x60]/g)]
  .map((match) => match[1].split('?')[0].replace(/\/$/, '')));
const backendApiRoutes = [...backendSource.matchAll(/app\.(?:get|post|patch|delete)\(\s*[\x27\x22\x60](\/api\/v1\/[^\x27\x22\x60]+)[\x27\x22\x60]/g)]
  .map((match) => match[1]);
assert.ok(backendApiRoutes.length > 0, 'backend API routes must be present in the bundled project');
for (const frontendPath of frontendApiPaths) {
  const matched = backendApiRoutes.some((route) => route === frontendPath
    || route.startsWith(`${frontendPath}/`)
    || frontendPath.startsWith(route.replace(/:\w+/g, '').replace(/\/$/, '')));
  assert.ok(matched, `frontend API path has no backend route: ${frontendPath}`);
}

for (const relative of sourceFiles) {
  assert.ok(bundledFileSet.has(relative), `Android bundle is missing: ${relative}`);
}
const capacitorFiles = bundledFiles.filter((relative) => !sourceFiles.includes(relative));
assert.deepEqual(capacitorFiles, ['cordova.js', 'cordova_plugins.js'], 'unexpected files in Android web bundle');
for (const relative of sourceFiles) {
  const sourceHash = crypto.createHash('sha256').update(fs.readFileSync(path.join(webDir, relative))).digest('hex');
  const bundledHash = crypto.createHash('sha256').update(fs.readFileSync(path.join(androidAssets, relative))).digest('hex');
  assert.equal(bundledHash, sourceHash, `Android bundle is stale: ${relative}`);
}

const jsDirectory = path.join(webDir, 'assets', 'js');
const appScripts = fs.readdirSync(jsDirectory).filter((file) => file.endsWith('.js'));
for (const file of appScripts) {
  const result = spawnSync(process.execPath, ['--check', path.join(jsDirectory, file)], { encoding: 'utf8' });
  assert.equal(result.status, 0, `${file} failed JavaScript syntax check:\n${result.stderr}`);
}

console.log(`App checks passed: ${appScripts.length} JavaScript files; ${sourceFiles.length} Android assets synchronized.`);
