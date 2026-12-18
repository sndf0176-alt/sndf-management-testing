const assert=require('node:assert/strict');
const {
  configuration,
  parseImageDataUrl,
  parseStorageValue,
  uploadPhoto,
  signedPhotoUrl,
  removePhoto
}=require('./supabase-photo-storage');

async function main(){
  const image='data:image/png;base64,aGVsbG8=';
  assert.equal(parseImageDataUrl(image).contentType,'image/png');
  assert.equal(parseImageDataUrl('data:image/gif;base64,aGVsbG8='),null);
  assert.equal(parseStorageValue('https://old.example/photo.jpg'),null);
  assert.deepEqual(configuration({}),{
    enabled:false,url:'',key:'',bucket:'sndf-attendance-photos'
  });
  assert.throws(()=>configuration({SUPABASE_URL:'https://example.supabase.co'}),/must be configured together/);
  await assert.rejects(uploadPhoto(image,{staffId:'S-1'},{NODE_ENV:'production'}),{
    status:503
  });

  const env={
    SUPABASE_URL:'https://sndf-test.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY:'server-only-test-key',
    SUPABASE_BUCKET:'sndf-attendance-photos'
  };
  const originalFetch=global.fetch;
  const calls=[];
  global.fetch=async(url,options)=>{
    calls.push({url:String(url),options});
    if(String(url).includes('/object/sign/')){
      return new Response(JSON.stringify({signedURL:'/object/sign/sndf-attendance-photos/point-update/a.png?token=private'}),
        {status:200,headers:{'Content-Type':'application/json'}});
    }
    return new Response('{}',{status:200,headers:{'Content-Type':'application/json'}});
  };
  try{
    const first=await uploadPhoto(image,{staffId:'S-1',category:'point-update',recordId:42},env);
    const second=await uploadPhoto(image,{staffId:'S-1',category:'point-update',recordId:42},env);
    assert.ok(first.uploaded&&second.uploaded);
    assert.notEqual(first.objectPath,second.objectPath,'each object must have a unique name');
    assert.ok(first.value.startsWith('supabase://sndf-attendance-photos/point-update/42/S-1/'));
    assert.equal(first.byteSize,5);
    assert.equal(calls[0].options.headers['x-upsert'],'false');
    assert.equal(calls[0].options.headers.Authorization,'Bearer server-only-test-key');

    const url=await signedPhotoUrl(first.value,env);
    assert.match(url,/https:\/\/sndf-test\.supabase\.co\/storage\/v1\/object\/sign\/sndf-attendance-photos\/point-update\/a\.png\?token=private/);
    await removePhoto(first.value,env);
    assert.ok(calls.some(call=>call.options.method==='DELETE'));
  }finally{
    global.fetch=originalFetch;
  }
  console.log('Supabase photo storage unit tests passed.');
}

main().catch(error=>{console.error(error);process.exitCode=1;});
