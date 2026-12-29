const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path");
test("NSIS creates HFM desktop shortcut and ships branded app icon",()=>{
 const p=require("../package.json");
 assert.equal(p.build.nsis.createDesktopShortcut,"always");
 assert.equal(p.build.nsis.shortcutName,"HFM KOREA HTS");
 assert.equal(p.build.win.icon,"build/icon.ico");
 assert(p.build.files.includes("build/icon.png"));
 assert(p.scripts["predist:win"].includes("prepare:icon"));
 const code=fs.readFileSync(path.join(__dirname,"../main.js"),"utf8");
 assert.equal((code.match(/icon:path\.join\(__dirname,"build","icon.png"\)/g)||[]).length,2);
});
