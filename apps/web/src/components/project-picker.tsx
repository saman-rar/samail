'use client';

import type * as React from 'react';
import type { Project } from '@mailstack/contracts';

import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';

export function ProjectPicker({
  projects,
  value,
  onChange,
}: {
  projects: Project[];
  value: string | undefined;
  onChange: (projectId: string) => void;
}): React.JSX.Element {
  return (
    <div className="space-y-1.5">
      <Label htmlFor="project-picker">Project</Label>
      <Select
        id="project-picker"
        value={value ?? ''}
        onChange={(event) => onChange(event.target.value)}
        disabled={projects.length === 0}
      >
        {projects.length === 0 ? <option value="">No projects yet</option> : null}
        {projects.map((project) => (
          <option key={project.id} value={project.id}>
            {project.name}
          </option>
        ))}
      </Select>
    </div>
  );
}
