'use client';

import React, { useState } from 'react';
import { kstToday } from '@/lib/kst';
import { RoomWorkOrderPanel } from '@/components/production/RoomWorkOrderPanel';

export const WorkOrderStatusView: React.FC = () => {
  const [workDate, setWorkDate] = useState<string>(() => kstToday());

  return (
    <div className="flex flex-col h-full min-h-0 bg-slate-50/60 p-3 overflow-hidden">
      <RoomWorkOrderPanel workDate={workDate} onWorkDateChange={setWorkDate} />
    </div>
  );
};
