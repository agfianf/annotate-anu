/** Settings of known model types, so that registering one needs only a name and an address. */

import type { ApiFormat, CoordinateFormat, ModelRegistrationRequest, OutputType } from '@/types/byom'

export const EMPTY_MODEL: ModelRegistrationRequest = {
  name: '',
  endpoint_url: '',
  auth_token: '',
  description: '',
  capabilities: {
    supports_text_prompt: false,
    supports_bbox_prompt: false,
    supports_auto_detect: false,
    supports_class_filter: false,
    supports_classification: false,
    output_types: ['bbox'],
    classes: undefined,
  },
  endpoint_config: {
    inference_path: '/inference',
    response_mapping: {
      boxes_field: 'boxes',
      scores_field: 'scores',
      masks_field: 'masks',
      labels_field: 'labels',
      num_objects_field: undefined,
    },
  },
}

export const PRESETS = {
  mockClassifier: {
    capabilities: {
      supports_text_prompt: false,
      supports_bbox_prompt: false,
      supports_auto_detect: false,
      supports_class_filter: false,
      supports_classification: true,
      output_types: [] as OutputType[],
      classes: undefined,
    },
    endpoint_config: {
      inference_path: '/classify',
      response_mapping: {
        boxes_field: '',
        scores_field: '',
        masks_field: undefined,
        labels_field: 'class_probabilities',
        num_objects_field: undefined,
      },
    },
  },
  yolov8: {
    capabilities: {
      supports_text_prompt: false,
      supports_bbox_prompt: false,
      supports_auto_detect: true,
      supports_class_filter: true,
      output_types: ['bbox'] as OutputType[],
      classes: undefined,
    },
    endpoint_config: {
      inference_path: '/predict',
      response_mapping: {
        boxes_field: 'predictions.boxes',
        scores_field: 'predictions.confidence',
        masks_field: undefined,
        labels_field: 'predictions.class_names',
        num_objects_field: undefined,
      },
    },
  },
  yolov11: {
    capabilities: {
      supports_text_prompt: false,
      supports_bbox_prompt: false,
      supports_auto_detect: true,
      supports_class_filter: true,
      output_types: ['bbox', 'polygon'] as OutputType[],
      classes: undefined,
    },
    endpoint_config: {
      inference_path: '/v1/detect',
      response_mapping: {
        boxes_field: 'detections.boxes',
        scores_field: 'detections.scores',
        masks_field: 'detections.masks',
        labels_field: 'detections.labels',
        num_objects_field: undefined,
      },
    },
  },
  sam3: {
    capabilities: {
      supports_text_prompt: true,
      supports_bbox_prompt: true,
      supports_auto_detect: false,
      supports_class_filter: false,
      output_types: ['polygon', 'mask'] as OutputType[],
      classes: undefined,
    },
    endpoint_config: {
      inference_path: '/inference',
      response_mapping: {
        boxes_field: 'boxes',
        scores_field: 'scores',
        masks_field: 'masks',
        labels_field: 'labels',
        num_objects_field: undefined,
      },
    },
  },
  ultralytics: {
    capabilities: {
      supports_text_prompt: false,
      supports_bbox_prompt: false,
      supports_auto_detect: true,
      supports_class_filter: true,
      output_types: ['bbox', 'polygon', 'mask'] as OutputType[],
      classes: undefined,
    },
    endpoint_config: {
      inference_path: '/inference',
      response_mapping: {
        boxes_field: 'results.boxes.xyxy',
        scores_field: 'results.boxes.conf',
        masks_field: 'results.masks.data',
        labels_field: 'results.names',
        num_objects_field: undefined,
      },
    },
  },
  mockDetector: {
    capabilities: {
      supports_text_prompt: false,
      supports_bbox_prompt: false,
      supports_auto_detect: true,
      supports_class_filter: true,
      supports_classification: false,
      output_types: ['bbox'] as OutputType[],
      classes: undefined,
    },
    endpoint_config: {
      inference_path: '/detect',
      response_mapping: {
        boxes_field: 'boxes',
        scores_field: 'scores',
        masks_field: undefined,
        labels_field: 'labels',
        num_objects_field: undefined,
      },
    },
  },
  mockSegmenter: {
    capabilities: {
      supports_text_prompt: true,
      supports_bbox_prompt: true,
      supports_auto_detect: true,
      supports_class_filter: true,
      supports_classification: false,
      output_types: ['bbox', 'polygon'] as OutputType[],
      classes: undefined,
    },
    endpoint_config: {
      inference_path: '/segment',
      response_mapping: {
        boxes_field: 'boxes',
        scores_field: 'scores',
        masks_field: 'masks',
        labels_field: 'labels',
        num_objects_field: undefined,
      },
    },
  },
  custom: {
    capabilities: {
      supports_text_prompt: false,
      supports_bbox_prompt: false,
      supports_auto_detect: true,
      supports_class_filter: true,
      output_types: ['bbox', 'polygon'] as OutputType[],
      classes: undefined,
    },
    endpoint_config: {
      inference_path: '/detect',
      response_mapping: {
        boxes_field: 'detections.bboxes',
        scores_field: 'detections.scores',
        masks_field: 'detections.masks',
        labels_field: 'detections.classes',
        num_objects_field: 'detections.count',
      },
    },
  },
  visionLlm: {
    capabilities: {
      supports_text_prompt: true,
      supports_bbox_prompt: false,
      supports_auto_detect: false,
      supports_class_filter: false,
      supports_classification: false,
      supports_query: true,
      output_types: ['bbox'] as OutputType[],
      classes: undefined,
    },
    endpoint_config: {
      api_format: 'openai_chat' as ApiFormat,
      inference_path: '/chat/completions',
      health_path: '/models', // There is no other address that all of them have
      model_name: '',
      coordinate_format: 'xyxy_1000' as CoordinateFormat,
      max_image_side: 1536,
    },
  },
  moondream: {
    capabilities: {
      supports_text_prompt: false,
      supports_bbox_prompt: false,
      supports_auto_detect: false,
      supports_class_filter: false,
      supports_classification: false,
      // Moondream-specific capabilities
      supports_query: true,
      supports_detect: true,
      supports_segment: true,
      supports_ocr: true,
      supports_caption: true,
      supports_point: true,
      output_types: ['bbox', 'polygon'] as OutputType[],
      classes: undefined,
    },
    endpoint_config: {
      inference_path: '/v1',  // Moondream uses /v1/detect, /v1/segment, etc. An address that ends with it does not get it twice
      response_mapping: {
        boxes_field: 'objects',
        scores_field: '',  // Moondream doesn't return confidence scores
        masks_field: 'path',
        labels_field: '',
        num_objects_field: undefined,
      },
    },
  },
}

export type PresetId = keyof typeof PRESETS
