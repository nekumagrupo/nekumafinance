// Board-side module. Keep the random bearer secret on the private iPad.
// Never use the user's Supabase session or persist their finance password.
export async function createDeviceLink(){
  const bytes=crypto.getRandomValues(new Uint8Array(32));
  const token=Array.from(bytes,b=>b.toString(16).padStart(2,"0")).join("");
  const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(token));
  const code=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("");
  return {token,code};
}
export async function readDeviceSnapshot({url,anonKey,token,signal}){
  if (!/^[0-9a-f]{64}$/.test(token)) throw new Error("Invalid device token");
  const endpoint=new URL("/rest/v1/rpc/casa_board_read",url);
  if(endpoint.protocol!=="https:" || !endpoint.hostname.endsWith(".supabase.co")) throw new Error("Invalid Supabase endpoint");
  const res=await fetch(endpoint,{method:"POST",cache:"no-store",credentials:"omit",redirect:"error",signal,
    headers:{"Content-Type":"application/json",apikey:anonKey,Authorization:"Bearer "+anonKey},
    body:JSON.stringify({p_token:token})});
  if(!res.ok) throw new Error("Nekuma unavailable");
  const data=await res.json();
  if(data===null) return null;
  if(data.snapshot?.version!==1||!Array.isArray(data.snapshot.calendar)||!Array.isArray(data.snapshot.salaries))throw new Error("Unknown snapshot format");
  return data;
}
