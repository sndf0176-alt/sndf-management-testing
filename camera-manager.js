(function(root,factory){
  const manager=factory();
  if(typeof module==='object'&&module.exports)module.exports=manager;
  if(root)root.SNDFCameraManager=manager;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  let stream=null;
  let pending=null;
  let attachedVideo=null;
  let generation=0;
  const requestTimeout=20000;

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
        let request;
        request=globalThis.navigator.mediaDevices.getUserMedia({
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
        }).finally(()=>{if(pending===request)pending=null;});
        pending=request;
      }
    }

    if(pending){
      const request=pending;
      let timeoutId;
      let timedOut=false;
      try{
        await Promise.race([
          request,
          new Promise((resolve,reject)=>{
            timeoutId=globalThis.setTimeout(()=>{
              timedOut=true;
              reject(new Error('Camera request timed out. Check camera permission and try again.'));
            },requestTimeout);
          })
        ]);
      }catch(error){
        if(timedOut&&pending===request){
          pending=null;
          generation++;
        }
        throw error;
      }finally{
        if(timeoutId!==undefined)globalThis.clearTimeout(timeoutId);
      }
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

  function capture(video,maxWidth,quality,metadata={}){
    if(!video?.videoWidth||!video?.videoHeight)return '';
    const maxDimension=Math.min(Number(maxWidth)||1600,1920);
    const scale=Math.min(1,maxDimension/Math.max(video.videoWidth,video.videoHeight));
    const width=Math.max(1,Math.round(video.videoWidth*scale));
    const height=Math.max(1,Math.round(video.videoHeight*scale));
    const canvas=video.ownerDocument.createElement('canvas');
    canvas.width=width;
    canvas.height=height;
    const context=canvas.getContext('2d');
    if(!context)throw new Error('Could not prepare the camera photo.');
    context.imageSmoothingEnabled=true;
    context.imageSmoothingQuality='high';
    // Preserve the complete camera frame: do not crop portrait photos into 16:9.
    context.drawImage(video,0,0,width,height);
    const lines=[metadata.date,metadata.time,metadata.address||metadata.gps].filter(Boolean);
    if(lines.length){
      const fontSize=Math.max(14,Math.round(width*.022));
      const lineHeight=Math.round(fontSize*1.45);
      const pad=Math.round(fontSize*.65);
      const boxHeight=pad*2+lineHeight*lines.length;
      context.save();
      context.fillStyle='rgba(0,0,0,.72)';
      context.fillRect(0,height-boxHeight,width,boxHeight);
      context.font=`600 ${fontSize}px Arial, sans-serif`;
      context.textBaseline='middle';
      context.fillStyle='#fff';
      lines.forEach((line,index)=>{
        const text=String(line);
        const maxTextWidth=width-pad*2;
        let display=text;
        while(display.length>8&&context.measureText(display).width>maxTextWidth)display=display.slice(0,-2)+'…';
        context.fillText(display,pad,height-boxHeight+pad+lineHeight*(index+.5),maxTextWidth);
      });
      context.restore();
    }
    return canvas.toDataURL('image/jpeg',Math.min(.94,Math.max(.65,Number(quality)||.88)));
  }

  return {open,release,capture,isActive};
});
