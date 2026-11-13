'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { OrganisationControlCentre } from '@/components/control-centre/OrganisationControlCentre';

export default function ControlCentrePage() {
  const router = useRouter();
  const [workspaceName, setWorkspaceName] = useState('Aarav Technologies');

  useEffect(() => {
    try {
      const cached = localStorage.getItem('orvexa_cached_workspace');
      if (cached) {
        const parsed = JSON.parse(cached);
        if (parsed?.workspace?.name) setWorkspaceName(parsed.workspace.name);
      }
    } catch {}
  }, []);

  return (
    <OrganisationControlCentre
      workspaceName={workspaceName}
      onGoToDashboard={() => router.push('/app/home')}
      onBack={() => router.push('/app/settings')}
    />
  );
}
