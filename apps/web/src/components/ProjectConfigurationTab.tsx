/** What a project is made of: its labels, its members and its settings. */

import { useEffect } from 'react';
import type { ProjectDetail } from '@/lib/api-client';
import { LabelsSection } from './project-config/LabelsSection';
import { MembersSection } from './project-config/MembersSection';
import { SettingsSection } from './project-config/SettingsSection';

interface ProjectConfigurationTabProps {
  project: ProjectDetail;
  onUpdate?: () => void;
}

export default function ProjectConfigurationTab({ project, onUpdate }: ProjectConfigurationTabProps) {
  const canEdit = project.user_role === 'owner' || project.user_role === 'maintainer';
  const handleChanged = () => onUpdate?.();

  // The tab loads after the address was read, so a link to a section has to be followed here.
  useEffect(() => {
    const { hash } = window.location;
    if (hash) document.getElementById(hash.slice(1))?.scrollIntoView();
  }, []);

  return (
    <div className="space-y-6">
      <LabelsSection project={project} canEdit={canEdit} onChanged={handleChanged} />
      <MembersSection projectId={project.id} canEdit={canEdit} />
      <SettingsSection project={project} canEdit={canEdit} onChanged={handleChanged} />
    </div>
  );
}
