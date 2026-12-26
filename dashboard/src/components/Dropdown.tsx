import React from 'react'

interface DropdownProps {
  label: string
  value: string
  onChange: (value: string) => void
  options: { value: string; label: string }[]
}

export const Dropdown: React.FC<DropdownProps> = ({ label, value, onChange, options }) => (
  <select aria-label={label} value={value} onChange={e => onChange(e.target.value)} className="field cursor-pointer">
    {options.map(o => (
      <option key={o.value} value={o.value}>{o.label}</option>
    ))}
  </select>
)
