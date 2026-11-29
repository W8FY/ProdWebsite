const requestForm=document.querySelector('#request-code'),verifyForm=document.querySelector('#verify-code'),status=document.querySelector('#status')
let email=''
async function submit(form,route,data){
 const button=form.querySelector('button');button.disabled=true
 try{const response=await fetch('/meshcore/api/'+route,{method:'POST',headers:{'Content-Type':'application/json','X-MeshCore-Request':'1'},body:JSON.stringify(data)});if(!response.ok)throw new Error(response.status===429?'Too many attempts. Try again later.':response.status===503?'Email delivery is unavailable. Please try again later.':'Sign-in failed. Check the code or request a new one.');return true}
 catch(error){status.textContent=error.message;return false}finally{button.disabled=false}
}
requestForm.onsubmit=async event=>{event.preventDefault();email=requestForm.elements.email.value.trim();status.textContent='Requesting code…';if(await submit(requestForm,'request-code',{email})){verifyForm.hidden=false;status.textContent='If this is the approved owner address, a code has been sent. It expires in 10 minutes.';verifyForm.elements.code.focus()}}
verifyForm.onsubmit=async event=>{event.preventDefault();status.textContent='Signing in…';if(await submit(verifyForm,'verify-code',{email,code:verifyForm.elements.code.value.trim()}))location.assign(new URLSearchParams(location.search).get('return')==='tracker'?'/meshcore/tracker/':'/meshcore/admin')}
