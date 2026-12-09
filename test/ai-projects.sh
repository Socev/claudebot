#!/usr/bin/env bash
# wv4517: ai-projects-sync in server.js — knipsel aipRonde/aipInfo laadt, /health telt per status en noemt alleen probleemmappen,
# aipRonde start niets zonder rol primair of zonder werkmap.
set -euo pipefail
cd "$(dirname "$0")/.."
D=$(mktemp -d); trap 'rm -rf "$D"' EXIT
node -e '
const fs=require("fs"),path=require("path"),vm=require("vm"),D=process.argv[1];
const s=require(require("path").resolve("test/server-bron.js")).plat();
const a=s.indexOf("const AIP_SCRIPT"), b=s.indexOf("if (SERVER_ECHT) {\n  setTimeout(aipRonde");
let fout=0; const t=(n,c)=>{console.log((c?"OK   ":"FOUT ")+n); if(!c) fout++;};
t("knipsel gevonden", a>0 && b>a);
const code=s.slice(a,b).split("/opt/data/scripts-staat/ai-projects/staat.json").join(D+"/staat.json");
fs.writeFileSync(D+"/staat.json",JSON.stringify({laatste_ronde:"x",mappen:{a:{status:"gekoppeld"},b:{status:"conflict"},c:{status:"zonder_repo"}}}));
let gestart=0;
const ctx={fs,path,console,spawn:function(){gestart++;throw new Error("nee");},rolPrimair:()=>false,logError:function(){},setTimeout,clearTimeout,process,Date,JSON,Object,String};
vm.createContext(ctx); vm.runInContext(code+"\n;globalThis.r=aipInfo(); aipRonde();",ctx);
t("per_status geteld", ctx.r.per_status.gekoppeld===1 && ctx.r.per_status.conflict===1 && ctx.r.mappen===3);
t("alleen probleemmap genoemd", ctx.r.problemen.length===1 && ctx.r.problemen[0].map==="b");
t("geen start zonder rol primair", gestart===0);
ctx.rolPrimair=()=>true; vm.runInContext("aipRonde();",ctx);
t("geen start zonder script of werkmap op deze machine", gestart===(fs.existsSync("/opt/data/ai-projects")&&fs.existsSync("/opt/data/mk-scripts/ai-projects/sync.py")?1:0));
process.exit(fout?1:0);
' "$D"
