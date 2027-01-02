-- Runs on a copy of a database that goes to another deployment, before anything starts on it. The copy must not be able to act for the people and services of the original: nobody is signed in, no stored password is left, and nothing that was under way goes on.
-- apps/api-core/src/tests/test_deployment_copy.py fails when a new table or column of this kind is missing here.

DELETE FROM refresh_tokens;
DELETE FROM personal_access_tokens;

UPDATE storage_connections SET secret_key = '';
UPDATE registered_models SET auth_token = NULL;
UPDATE cvat_imports SET secret = NULL;

-- The worker takes these up by itself as soon as it starts
UPDATE auto_label_runs SET status = 'stopped', finished_at = now() WHERE status IN ('waiting', 'running');
UPDATE cvat_import_projects SET state = 'stopped', step = NULL WHERE state IN ('waiting', 'working');
UPDATE cvat_imports SET status = 'stopped', finished_at = now() WHERE status IN ('waiting', 'running');
UPDATE dataset_versions SET state = 'failed', error = 'It was not finished when this copy was made' WHERE state = 'freezing';

-- These wait for a worker that has never heard of them
UPDATE exports SET status = 'failed' WHERE status IN ('pending', 'processing');
UPDATE quality_jobs SET status = 'cancelled' WHERE status IN ('pending', 'processing');
