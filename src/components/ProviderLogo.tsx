import type { CSSProperties } from 'react'
import type { AgentKind } from '../../shared/types'
import claudeLogo from '../assets/providers/claude.svg'
import geminiLogo from '../assets/providers/gemini.svg'
import localTerminalLogo from '../assets/providers/local-terminal.svg'
import openAiLogo from '../assets/providers/openai.svg'

type ProviderLogoVariant = 'card' | 'tree'

interface ProviderLogoProps {
  kind: AgentKind
  command?: string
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

function providerMetadata(kind: AgentKind, command = ''): ProviderMetadata {
  switch (kind) {
    case 'codex':
      return { key: 'openai', label: 'OpenAI · Codex', logo: openAiLogo }
    case 'claude':
      return { key: 'anthropic', label: 'Anthropic · Claude', logo: claudeLogo }
    case 'antigravity':
      return {
        key: 'google',
        label: command.trim().split(/\s+/, 1)[0]?.split('/').at(-1)?.toLowerCase() === 'gemini'
          ? 'Google · Gemini CLI'
          : 'Google · Antigravity CLI',
        logo: geminiLogo,
      }
    default:
      return { key: 'local', label: 'Local process', logo: localTerminalLogo }
  }
}

export function ProviderLogo({ kind, command, variant = 'card' }: ProviderLogoProps) {
  const provider = providerMetadata(kind, command)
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
