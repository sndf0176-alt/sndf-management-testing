(function(root,factory){
  const session=factory(root);
  if(typeof module==='object'&&module.exports)module.exports=session;
  if(root)root.SNDFSession=session;
})(typeof globalThis!=='undefined'?globalThis:this,function(root){
  const key='sndfUser';
  const roles=new Set(['master_admin','admin','field_officer','officer','supervisor','guard']);

  function normalize(value){
    if(!value||typeof value!=='object'||Array.isArray(value))return null;
    const staffId=typeof value.staff_id==='string'?value.staff_id.trim():'';
    const role=typeof value.role==='string'?value.role:'';
    const token=typeof value.auth_token==='string'&&value.auth_token
      ?value.auth_token
      :typeof value.token==='string'?value.token:'';
    if(!staffId||!roles.has(role)||!token)return null;
    return {...value,staff_id:staffId,role,auth_token:token,token};
  }

  function read(storage,label){
    try{
      const serialized=storage.getItem(key);
      if(!serialized)return null;
      let parsed;
      try{parsed=JSON.parse(serialized);}
      catch(error){
        console.warn(`${label} login session is invalid and was removed:`,error.message);
        storage.removeItem(key);
        return null;
      }
      const user=normalize(parsed);
      if(!user){
        console.warn(`${label} login session is incomplete and was removed.`);
        storage.removeItem(key);
      }
      return user;
    }catch(error){
      console.warn(`${label} login session could not be read:`,error.message);
      return null;
    }
  }

  function persist(value){
    const user=normalize(value);
    if(!user)throw new Error('Cannot save an incomplete login session.');
    const serialized=JSON.stringify(user);
    root.sessionStorage.setItem(key,serialized);
    try{root.localStorage.setItem(key,serialized);}
    catch(error){console.warn('Persistent login session could not be saved:',error.message);}
    return user;
  }

  function restore(){
    const sessionUser=read(root.sessionStorage,'Session');
    const localUser=read(root.localStorage,'Persistent');
    const user=sessionUser||localUser;
    if(!user)return null;
    try{return persist(user);}
    catch(error){
      console.error('Login session could not be restored:',error.message);
      return user;
    }
  }

  function clear(){
    for(const [storage,label] of [[root.sessionStorage,'Session'],[root.localStorage,'Persistent']]){
      try{storage.removeItem(key);}
      catch(error){console.error(`${label} login session could not be cleared:`,error.message);}
    }
  }

  function expire(){
    clear();
    const target=new URL('login.html?expired=1',root.location.href);
    root.location.replace(target.href);
  }

  return {normalize,persist,restore,clear,expire};
});
