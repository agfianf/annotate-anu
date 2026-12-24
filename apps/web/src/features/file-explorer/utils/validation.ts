/**
 * Validation utilities for file explorer
 */

/**
 * Regex pattern for valid folder names
 * Allows: alphanumeric characters, hyphens, and underscores
 */
export const FOLDER_NAME_REGEX = /^[a-zA-Z0-9_-]+$/

/**
 * Validation result interface
 */
export interface ValidationResult {
  valid: boolean
  error?: string
}

/**
 * Validate a folder path with "/" separators
 * Each segment must be valid (alphanumeric, hyphens, underscores)
 *
 * @param path - The folder path to validate (e.g., "folder1/folder2")
 * @returns Validation result with error message if invalid
 */
export function validateFolderPath(path: string): ValidationResult {
  const trimmed = path.trim()

  if (!trimmed) {
    return { valid: false, error: 'Give the folder a name' }
  }

  // Split by "/" and validate each segment
  const segments = trimmed.split('/').filter((s) => s.length > 0)

  if (segments.length === 0) {
    return { valid: false, error: 'Give the folder a name' }
  }

  // Validate each folder name in the path
  for (const segment of segments) {
    if (!FOLDER_NAME_REGEX.test(segment)) {
      return {
        valid: false,
        error: `"${segment}" cannot be a folder name. Use only letters, numbers, - and _`,
      }
    }
  }

  return { valid: true }
}
