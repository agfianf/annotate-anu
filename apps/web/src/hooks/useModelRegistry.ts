/**
 * Hook for managing model registry state
 */

import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import toast from 'react-hot-toast'
import { describeError } from '../lib/api-error'
import { modelsQuery } from '../lib/queries'
import { detectProvider } from '../lib/vision-models'
import type { AvailableModel, RegisteredModel } from '../types/byom'

const STORAGE_KEY = 'selected_model_id'
const NO_MODELS: RegisteredModel[] = []
const API_URL = import.meta.env.VITE_SAM3_API_URL !== undefined
  ? import.meta.env.VITE_SAM3_API_URL
  : 'http://localhost:18710'

/**
 * SAM3 built-in model definition
 */
const SAM3_BUILTIN: AvailableModel = {
  id: 'sam3',
  name: 'SAM3 (Built-in)',
  type: 'builtin',
  provider: 'sam3',
  endpoint_url: API_URL,
  capabilities: {
    supports_text_prompt: true,
    supports_bbox_prompt: true,
    supports_auto_detect: false,
    supports_class_filter: false,
    supports_classification: false,
    output_types: ['polygon'],
    classes: undefined,
  },
  is_healthy: true,
  description: 'Segment Anything Model 3 - General purpose segmentation',
}

// Note: Mock Classifier is no longer built-in. Users must register it via Model Configuration
// with custom classes. This allows more flexibility in defining classification categories.

/**
 * @param allowedModelIds - Models the project is limited to; none named means that every model may be used, as the project's settings say
 * @param enabled - Defer fetching registered models until a caller actually needs them
 */
export function useModelRegistry(allowedModelIds?: string[] | null, enabled = true) {
  const { data: registeredModels = NO_MODELS, error, isPending, refetch } = useQuery({ ...modelsQuery, enabled })
  const [selectedModelId, setSelectedModelId] = useState<string>(() => {
    // Load from localStorage
    return localStorage.getItem(STORAGE_KEY) || 'sam3'
  })
  /**
   * Compute all available models (SAM3 + BYOM + Moondream), filtered by project if applicable
   */
  const allModels: AvailableModel[] = useMemo(() => {
    const externalModels: AvailableModel[] = registeredModels
      .filter((m) => m.is_active)
      .map((m) => {
        const provider = detectProvider(m)
        return {
          id: m.id,
          name: m.name,
          type: 'byom' as const,
          provider,
          endpoint_url: m.endpoint_url,
          capabilities: m.capabilities || {
            supports_text_prompt: false,
            supports_bbox_prompt: false,
            supports_auto_detect: true,
            supports_class_filter: false,
            supports_classification: false,
            output_types: ['bbox'],
          },
          is_healthy: m.is_healthy,
          description: m.description || undefined,
        }
      })

    // Combine SAM3 + external models (BYOM and Moondream)
    const allAvailable = [SAM3_BUILTIN, ...externalModels]

    return allowedModelIds?.length ? allAvailable.filter((m) => allowedModelIds.includes(m.id)) : allAvailable
  }, [registeredModels, allowedModelIds])

  /**
   * Get currently selected model
   */
  const selectedModel = useMemo(() => {
    const found = allModels.find((m) => m.id === selectedModelId)
    return found || allModels[0] // Fallback to SAM3
  }, [allModels, selectedModelId])

  /**
   * Select a model
   */
  const selectModel = (id: string) => {
    const model = allModels.find((m) => m.id === id)
    if (!model) {
      console.warn(`[useModelRegistry] Model ${id} not found`)
      return
    }

    console.log(`[useModelRegistry] Selecting model: ${model.name}`)
    setSelectedModelId(id)
    localStorage.setItem(STORAGE_KEY, id)
    toast.success(`Switched to ${model.name}`)
  }

  /**
   * Refresh models list
   */
  const refreshModels = async () => {
    const answer = await refetch()
    // Without a list, the page itself says that it failed
    if (answer.error && answer.data) toast.error(describeError(answer.error))
  }

  return {
    allModels,
    selectedModel,
    selectModel,
    registeredModels,
    refreshModels,
    loading: isPending,
    error: error && registeredModels === NO_MODELS ? describeError(error) : null,
  }
}
