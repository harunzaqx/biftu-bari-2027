import React, {useEffect, useState} from 'react';
import {RelaxLoungePanel} from '../components/RelaxLoungePanel';
import {clearRelaxDeepLinkParams, readRelaxDeepLink} from '../services/relaxService';

export const RelaxView: React.FC = () => {
  const [deepLink] = useState<{mode: 'full' | 'radio' | null; query: string}>(() => {
    const dl = readRelaxDeepLink();
    return dl.active ? {mode: dl.mode, query: dl.query} : {mode: null, query: ''};
  });

  useEffect(() => {
    if (readRelaxDeepLink().active) {
      clearRelaxDeepLinkParams();
    }
  }, []);

  return (
    <div className="max-w-6xl mx-auto pb-28">
      <RelaxLoungePanel initialMode={deepLink.mode} initialQuery={deepLink.query} />
    </div>
  );
};

export default RelaxView;
