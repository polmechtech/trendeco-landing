if(process.env.VERCEL_ENV==="production"){
try{
const r=await fetch("https://api.resend.com/emails?limit=10",{headers:{Authorization:"Bearer "+process.env.RESEND_API_KEY},signal:AbortSignal.timeout(7000)});
const data=await r.json();
console.log("ArchiveStatus",r.status,["restricted_api_key","validation_error","missing_api_key","invalid_api_key","rate_limit_exceeded","application_error"].includes(data.name)?data.name:"other",Array.isArray(data.data));
}catch{console.log("ArchiveStatus unavailable")}
}