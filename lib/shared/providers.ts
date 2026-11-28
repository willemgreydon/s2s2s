export const CHANNELS = [
  {id:'facebook',name:'Facebook Pages',mode:'supported',detail:'Page text and single image via Meta Graph API'},
  {id:'instagram',name:'Instagram',mode:'supported',detail:'Professional accounts; one public HTTPS image (no reels/carousels yet)'},
  {id:'linkedin',name:'LinkedIn',mode:'supported',detail:'Member text posts; media uploader not implemented'},
  {id:'tiktok',name:'TikTok',mode:'planned',detail:'Official Content Posting API: review, permission and media handling required'},
  {id:'snapchat',name:'Snapchat',mode:'planned',detail:'Public Profile API onboarding and media pipeline required'},
  {id:'threads',name:'Threads',mode:'planned',detail:'Threads API, account authorization and publishing workflows'},
  {id:'youtube',name:'YouTube',mode:'planned',detail:'YouTube Data API uploads and quota/verification controls'},
  {id:'pinterest',name:'Pinterest',mode:'planned',detail:'Pinterest API Pins, boards and media validation'},
  {id:'x',name:'X',mode:'planned',detail:'X API commercial access, posting policies and media support'},
] as const;
export type Platform = typeof CHANNELS[number]['id'];
export const PUBLISHABLE = new Set<string>(['facebook','instagram','linkedin']);
export function composeCaption(caption: string, hashtags: string[]) {
  const tags = [...new Set(hashtags.map(h=>h.trim().replace(/^#+/,'')).filter(Boolean))].map(h=>`#${h}`);
  return [caption.trim(),tags.join(' ')].filter(Boolean).join('\n\n');
}
