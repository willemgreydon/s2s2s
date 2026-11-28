import { composeCaption } from './providers';
/** Conservative preflight only: official providers may impose additional evolving limits. */
export function validatePublishTarget(provider:string,caption:string,hashtags:string[],assetMimes:string[],mediaAccessible:boolean):string|null {
  const full=composeCaption(caption,hashtags);
  if(!full.trim())return 'A post needs text or permitted media';
  if(provider==='linkedin') {
    if(assetMimes.length)return 'LinkedIn adapter currently supports text-only posts. Create a separate text variant.';
    if(full.length>3000)return 'LinkedIn text exceeds the 3,000 character limit.';
    return null;
  }
  if(provider==='facebook') {
    if(assetMimes.length>1)return 'Facebook adapter supports at most one image per post.';
    if(assetMimes.some(m=>!['image/jpeg','image/png'].includes(m)))return 'Facebook adapter requires JPEG or PNG.';
    return null;
  }
  if(provider==='instagram') {
    if(assetMimes.length!==1 || assetMimes.some(m=>!['image/jpeg','image/png'].includes(m)))
      return 'Instagram adapter requires exactly one JPEG or PNG image.';
    if(full.length>2200)return 'Instagram caption exceeds the 2,200 character limit.';
    if(!mediaAccessible)return 'Set PUBLIC_MEDIA_BASE_URL to reachable HTTPS before scheduling Instagram.';
    return null;
  }
  return 'Publishing adapter not implemented for this channel.';
}
