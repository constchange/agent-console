import type { CSSProperties } from 'react'
import type { AgentKind } from '../../shared/types'
import claudeLogo from '../assets/providers/claude.svg'
import geminiLogo from '../assets/providers/gemini.svg'
import localTerminalLogo from '../assets/providers/local-terminal.svg'
import openAiLogo from '../assets/providers/openai.svg'

type ProviderLogoVariant = 'card' | 'tree'

interface ProviderLogoProps {
  kind: AgentKind
  variant?: ProviderLogoVariant
}

interface ProviderMetadata {
  key: 'openai' | 'anthropic' | 'google' | 'local'
  label: string
  logo: string
}

interface ProviderLogoStyle extends CSSProperties {
  '--provider-logo-mask': string
}

function providerMetadata(kind: AgentKind): ProviderMetadata {
  switch (kind) {
    case 'codex':
      return { key: 'openai', label: 'OpenAI · Codex', logo: openAiLogo }
    case 'claude':
      return { key: 'anthropic', label: 'Anthropic · Claude', logo: claudeLogo }
    case 'antigravity':
      return { key: 'google', label: 'Google · Gemini / Antigravity', logo: geminiLogo }
    default:
      return { key: 'local', label: 'Local process', logo: localTerminalLogo }
  }
}

export function ProviderLogo({ kind, variant = 'card' }: ProviderLogoProps) {
  const provider = providerMetadata(kind)
  const style: ProviderLogoStyle = {
    '--provider-logo-mask': `url("${provider.logo}")`,
  }

  return (
    <span
      className={`provider-logo provider-logo--${provider.key} provider-logo--${variant}`}
      data-provider={provider.key}
      role="img"
      aria-label={provider.label}
      title={provider.label}
      style={style}
    >
      <span className="provider-logo__mark" aria-hidden="true" />
    </span>
  )
}
