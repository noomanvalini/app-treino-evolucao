'use client';

import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import ClipzBodyIcon from '@/components/ClipzBodyIcon';

export default function InstallPWA() {
  const [deferredPrompt, setDeferredPrompt] = useState<any>(null);
  const [showBanner, setShowBanner] = useState(false);

  useEffect(() => {
    const handleBeforeInstallPrompt = (e: Event) => {
      // Prevent Chrome 67 and earlier from automatically showing the prompt
      e.preventDefault();
      // Stash the event so it can be triggered later.
      setDeferredPrompt(e);
      // Show the install banner
      setShowBanner(true);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    };
  }, []);

  const handleInstallClick = async () => {
    if (!deferredPrompt) return;
    
    // Show the install prompt
    deferredPrompt.prompt();
    
    // Wait for the user to respond to the prompt
    const { outcome } = await deferredPrompt.userChoice;
    console.log(`User response to the install prompt: ${outcome}`);
    
    // We've used the prompt, and can't use it again
    setDeferredPrompt(null);
    setShowBanner(false);
  };

  if (!showBanner) return null;

  return (
    <div className="bg-[#151413] border-b border-white/[0.08] text-[#f8fafc] px-4 py-3 flex items-center justify-between text-sm md:max-w-md mx-auto md:rounded-[16px] md:border md:mt-4 md:shadow-lg">
      <div className="flex items-center gap-2">
        <div className="p-1.5 rounded-[10px] bg-[#f59e0b]/15 text-[#ffb95f] flex items-center justify-center">
          <ClipzBodyIcon className="h-4 w-4 text-[#ffb95f]" />
        </div>
        <div>
          <p className="font-semibold text-xs">Instalar ClipzBody</p>
          <p className="text-[10px] text-[#94a3b8]">Instale no celular para usar offline e ter acesso rápido</p>
        </div>
      </div>
      <div className="flex items-center gap-3">
        <button
          onClick={handleInstallClick}
          className="bg-[#f59e0b] hover:bg-[#ffb95f] text-[#100F0F] font-bold px-3.5 py-1.5 rounded-full text-xs transition-colors"
        >
          Instalar
        </button>
        <button
          onClick={() => setShowBanner(false)}
          className="text-[#94a3b8] hover:text-[#f8fafc]"
          aria-label="Fechar"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
