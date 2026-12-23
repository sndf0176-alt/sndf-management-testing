const assert=require('node:assert/strict');
const camera=require('./camera-manager');

async function main(){
  const tracks=[];
  let requests=0;
  const sharedStream={
    getVideoTracks:()=>tracks,
    getTracks:()=>tracks
  };
  const track={
    readyState:'live',
    addEventListener(){},
    stop(){this.readyState='ended';}
  };
  tracks.push(track);
  Object.defineProperty(globalThis,'navigator',{
    configurable:true,
    value:{mediaDevices:{getUserMedia:async()=>{requests++;await new Promise(resolve=>setTimeout(resolve,5));return sharedStream;}}}
  });
  globalThis.isSecureContext=true;
  const makeVideo=()=>({
    srcObject:null,muted:false,videoWidth:640,videoHeight:480,
    ownerDocument:{createElement:()=>({
      width:0,height:0,getContext:()=>({
        imageSmoothingQuality:'',
        save(){},restore(){},translate(){},rotate(){},drawImage(){},
      }),
      toDataURL:()=> 'data:image/jpeg;base64,dGVzdA=='
    })},
    setAttribute(){},
    play:async()=>{}
  });

  const first=makeVideo();
  const second=makeVideo();
  await Promise.all([
    camera.open(first,{facingMode:{ideal:'user'}}),
    camera.open(second,{facingMode:{ideal:'environment'}})
  ]);
  assert.equal(requests,1,'simultaneous camera requests should share one stream');
  assert.equal([first,second].filter(video=>video.srcObject===sharedStream).length,1,
    'the stream should be attached to only one preview');
  assert.equal(camera.isActive(),true);
  const activeVideo=first.srcObject===sharedStream?first:second;
  assert.equal(camera.capture(activeVideo,1280,.84),'data:image/jpeg;base64,dGVzdA==');

  camera.release();
  assert.equal(track.readyState,'ended','release should stop the camera tracks');
  assert.equal(first.srcObject,null);
  assert.equal(second.srcObject,null,'release should detach the preview');
  assert.equal(camera.isActive(),false);

  let resolveTimedOutRequest;
  let triggerCameraTimeout;
  const originalSetTimeout=globalThis.setTimeout;
  const originalClearTimeout=globalThis.clearTimeout;
  const timedOutTrack={readyState:'live',addEventListener(){},stop(){this.readyState='ended';}};
  Object.defineProperty(globalThis,'navigator',{
    configurable:true,
    value:{mediaDevices:{getUserMedia:()=>new Promise(resolve=>{resolveTimedOutRequest=resolve;})}}
  });
  globalThis.setTimeout=callback=>{triggerCameraTimeout=callback;return 1;};
  globalThis.clearTimeout=()=>{};
  const timedOutOpen=camera.open(makeVideo());
  triggerCameraTimeout();
  await assert.rejects(timedOutOpen,/request timed out/);
  globalThis.setTimeout=originalSetTimeout;
  globalThis.clearTimeout=originalClearTimeout;
  resolveTimedOutRequest({getTracks:()=>[timedOutTrack],getVideoTracks:()=>[timedOutTrack]});
  await new Promise(resolve=>originalSetTimeout(resolve,0));
  assert.equal(timedOutTrack.readyState,'ended','a camera stream arriving after timeout should be stopped');

  let resolveLateRequest;
  const lateTrack={readyState:'live',addEventListener(){},stop(){this.readyState='ended';}};
  Object.defineProperty(globalThis,'navigator',{
    configurable:true,
    value:{mediaDevices:{getUserMedia:()=>new Promise(resolve=>{resolveLateRequest=resolve;})}}
  });
  const lateOpen=camera.open(makeVideo());
  camera.release();
  resolveLateRequest({getTracks:()=>[lateTrack],getVideoTracks:()=>[lateTrack]});
  await assert.rejects(lateOpen,/cancelled/);
  assert.equal(lateTrack.readyState,'ended','a pending camera request must be stopped after navigation');
  console.log('Central camera manager tests passed.');
}

main().catch(error=>{console.error(error);process.exitCode=1;});
