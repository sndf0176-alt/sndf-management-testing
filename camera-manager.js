(function(root,factory){
  const manager=factory();
  if(typeof module==='object'&&module.exports)module.exports=manager;
  if(root)root.SNDFCameraManager=manager;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  let stream=null;
  let pending=null;
  let attachedVideo=null;
  let generation=0;

  function isActive(){
    return !!stream&&stream.getVideoTracks().some(track=>track.readyState==='live');
  }

  async function open(video,constraints){
    if(!video)throw new Error('A camera preview element is required.');
    if(!globalThis.isSecureContext)throw new Error('Camera access requires HTTPS.');
    if(!globalThis.navigator?.mediaDevices?.getUserMedia)throw new Error('Camera access is not available in this browser.');

    if(!isActive()){
      if(!pending){
        const requestGeneration=generation;
        pending=globalThis.navigator.mediaDevices.getUserMedia({
          video:constraints||{facingMode:{ideal:'environment'}},
          audio:false
        }).then(result=>{
          if(requestGeneration!==generation){
            result.getTracks().forEach(track=>track.stop());
            throw new Error('Camera request was cancelled because you left the camera screen.');
          }
          stream=result;
          result.getTracks().forEach(track=>track.addEventListener('ended',release,{once:true}));
          return result;
        }).finally(()=>{pending=null;});
      }
      await pending;
    }else if(pending){
      await pending;
    }

    if(attachedVideo&&attachedVideo!==video)attachedVideo.srcObject=null;
    attachedVideo=video;
    video.srcObject=stream;
    video.setAttribute('playsinline','');
    video.muted=true;
    try{await video.play();}
    catch(error){release();throw error;}
    return stream;
  }

  function release(){
    generation++;
    const current=stream;
    stream=null;
    if(attachedVideo){
      attachedVideo.srcObject=null;
      attachedVideo=null;
    }
    if(current)current.getTracks().forEach(track=>track.stop());
  }

  function capture(video,maxWidth,quality){
    if(!video?.videoWidth||!video?.videoHeight)return '';
    const width=Math.min(Number(maxWidth)||1280,1280);
    const height=Math.round(width*9/16);
    const canvas=video.ownerDocument.createElement('canvas');
    canvas.width=width;
    canvas.height=height;
    const context=canvas.getContext('2d');
    if(!context)throw new Error('Could not prepare the camera photo.');
    context.imageSmoothingQuality='high';
    const sourceWidth=video.videoWidth;
    const sourceHeight=video.videoHeight;
    const portrait=sourceHeight>sourceWidth;
    const rotatedWidth=portrait?sourceHeight:sourceWidth;
    const rotatedHeight=portrait?sourceWidth:sourceHeight;
    const scale=Math.max(width/rotatedWidth,height/rotatedHeight);
    const drawWidth=rotatedWidth*scale;
    const drawHeight=rotatedHeight*scale;
    context.save();
    if(portrait){
      context.translate(width/2,height/2);
      context.rotate(Math.PI/2);
      context.drawImage(video,-drawWidth/2,-drawHeight/2,drawWidth,drawHeight);
    }else{
      context.drawImage(video,(width-drawWidth)/2,(height-drawHeight)/2,drawWidth,drawHeight);
    }
    context.restore();
    return canvas.toDataURL('image/jpeg',Number(quality)||.84);
  }

  return {open,release,capture,isActive};
});
