import {createRequire} from 'node:module';
import path from 'node:path';
const require=createRequire(import.meta.url);
const lines=data=>(data.blocks||[]).flatMap(b=>(b.paragraphs||[]).flatMap(p=>p.lines||[]));
const tankTag=text=>/^SW[#¥]?([123])$/.exec(text.toUpperCase().replace(/\s/g,'').replace(/L$/,'1'))?.[1];

export function parseTankText(text){
  const values={};
  for(const line of text.split(/[\r\n]+/)){
    const match=/^\s*(TOP|OP|OIL|DIL|SW)\s*[:.]?\s*(\d{1,2}\.\d)\s*(?:FT|IT|F|£)?\s*$/i.exec(line);
    if(!match)continue;
    const key=/^(TOP|OP)$/i.test(match[1])?'totalFeet':/^(OIL|DIL)$/i.test(match[1])?'oilFeet':'saltwaterFeet';
    const value=Number(match[2]);if(value>=0&&value<=40)values[key]=value;
  }
  return values;
}

export function consensusTank(reads){
  const out={totalFeet:null,oilFeet:null,saltwaterFeet:null};
  for(const field of Object.keys(out)){
    const counts=new Map();for(const read of reads)if(Number.isFinite(read[field]))counts.set(read[field],(counts.get(read[field])||0)+1);
    const candidates=[...counts].filter(([,n])=>n>=2).sort((a,b)=>b[1]-a[1]);
    if(candidates.length===1||candidates.length>1&&candidates[0][1]>candidates[1][1])out[field]=candidates[0][0];
  }
  // Contradiction means review, NEVER derive a missing number by subtraction.
  if(out.totalFeet!==null&&(out.oilFeet===null||out.saltwaterFeet===null||((out.oilFeet!==null&&out.oilFeet>out.totalFeet)||
    (out.saltwaterFeet!==null&&out.saltwaterFeet>out.totalFeet)||
    (out.oilFeet!==null&&out.saltwaterFeet!==null&&Math.abs(out.totalFeet-out.oilFeet-out.saltwaterFeet)>.21))))out.totalFeet=null;
  return out;
}

/** Local OCR only. Pixel geometry follows recognized tank IDs, not photo-wide
 * fixed regions. Two distinct tagged columns must establish the layout. */
export async function readChordScreen(image){
  const [{default:sharp},{createWorker,PSM}]=await Promise.all([import('sharp'),import('tesseract.js')]);
  const input=sharp(image,{limitInputPixels:24_000_000}),meta=await input.metadata();
  if(!meta.width||!meta.height)throw Error('Invalid image');
  const worker=await createWorker('eng',1,{langPath:path.dirname(require.resolve('@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz')),cacheMethod:'none'});
  try{
    const small=await input.clone().resize({width:450}).png().toBuffer();
    const normalized=await sharp(small).resize({width:1800}).median(3).greyscale().normalise().png().toBuffer();
    await worker.setParameters({tessedit_pageseg_mode:PSM.SPARSE_TEXT});
    const data=(await worker.recognize(normalized,{}, {blocks:true})).data;
    const ls=lines(data),tags=ls.map(l=>({id:Number(tankTag(l.text)),x:(l.bbox.x0+l.bbox.x1)/2,y:(l.bbox.y0+l.bbox.y1)/2})).filter(t=>t.id);
    // Require adjacent IDs and level labels below them; no arbitrary screenshot
    // or other pad layout can be assigned this three-column HMI by default.
    let pair=null;
    for(const a of tags)for(const b of tags)if(b.id===a.id+1&&b.x>a.x&&Math.abs(a.y-b.y)<60){
      if(!pair||a.y>pair[0].y)pair=[a,b];
    }
    if(!pair)return {layout:'unrecognized',unit:'decimal_feet',tanks:[],status:'needs_review',issues:['Tank IDs/layout unreadable']};
    const [a,b]=pair,spacing=b.x-a.x;
    if(spacing<150||spacing>800)return {layout:'unrecognized',unit:'decimal_feet',tanks:[],status:'needs_review',issues:['Ambiguous tank spacing']};
    const valueLines=ls.filter(l=>/top|oil|sw:/i.test(l.text)&&l.bbox.y0>a.y+spacing);
    const ys=valueLines.map(l=>l.bbox.y0).sort((x,y)=>x-y);
    if(!ys.length)return {layout:'unrecognized',unit:'decimal_feet',tanks:[],status:'needs_review',issues:['Level rows unreadable']};
    const topY=ys[0]-spacing*.10,scale=meta.width/1800;
    const tanks=[];
    await worker.setParameters({tessedit_pageseg_mode:PSM.SINGLE_BLOCK});
    for(let id=1;id<=3;id++){
      const center=a.x+(id-a.id)*spacing;
      const crop={left:Math.round((center-spacing*.49)*scale),top:Math.round(topY*scale),
        width:Math.round(spacing*.98*scale),height:Math.round(spacing*.62*scale)};
      if(crop.left<0||crop.top<0||crop.left+crop.width>meta.width||crop.top+crop.height>meta.height)continue;
      const reads=[];
      for(const width of [80,100,120,140])for(const channel of [0,1,2]){
        const reduced=await input.clone().extract(crop).extractChannel(channel).resize({width}).png().toBuffer();
        const prepared=await sharp(reduced).resize({width:660}).normalise().png().toBuffer();
        reads.push(parseTankText((await worker.recognize(prepared)).data.text));
      }
      // Missing tag must not turn a positional guess into a verified tank ID.
      let tagVerified=tags.some(t=>t.id===id&&Math.abs(t.x-center)<spacing*.2&&Math.abs(t.y-a.y)<80);
      if(!tagVerified){
        const tagCrop={left:Math.round((center-spacing*.4)*scale),top:Math.round((a.y-spacing*.65)*scale),
          width:Math.round(spacing*.8*scale),height:Math.round(spacing*.9*scale)};
        if(tagCrop.left>=0&&tagCrop.top>=0&&tagCrop.left+tagCrop.width<=meta.width&&tagCrop.top+tagCrop.height<=meta.height){
          let matches=0;
          await worker.setParameters({tessedit_pageseg_mode:PSM.SPARSE_TEXT});
          for(const channel of [0,1,2]){
            const buf=await input.clone().extract(tagCrop).extractChannel(channel).resize({width:100}).png().toBuffer();
            const prepared=await sharp(buf).resize({width:600}).normalise().png().toBuffer();
            const text=(await worker.recognize(prepared)).data.text.toUpperCase().replace(/\s/g,'');
            if(new RegExp('SW[#¥]'+id).test(text))matches++;
          }
          tagVerified=matches>=2;
          await worker.setParameters({tessedit_pageseg_mode:PSM.SINGLE_BLOCK});
        }
      }
      const values=tagVerified?consensusTank(reads):{totalFeet:null,oilFeet:null,saltwaterFeet:null};
      tanks.push({tankId:'SW'+id,tagVerified,unit:'decimal_feet',...values,
        status:tagVerified&&Object.values(values).every(v=>v!==null)?'read':'needs_review'});
    }
    return {layout:'sw_total_oil_saltwater',unit:'decimal_feet',tanks,
      status:tanks.length===3&&tanks.every(t=>t.status==='read')?'read':'needs_review',
      issues:['Independent tank measurements; no equalization or barrel quantity assumed']};
  }finally{await worker.terminate();}
}
