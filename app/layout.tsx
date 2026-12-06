import type { Metadata } from 'next';
import './globals.css';
export const metadata:Metadata={title:'s2s2s — Social Media Automation Engine',
  description:'Everything is a signal. Source. Synthesis. Social.',robots:{index:false,follow:false},
  icons:{apple:'/apple-touch-icon.png'}};
export default function RootLayout({children}:{children:React.ReactNode}) {
  return <html lang="en"><body>{children}</body></html>;
}
