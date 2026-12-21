-- Remove only the two fixed demo seed identities; preserve all real users and device ownership.
DELETE FROM auth_sessions
WHERE user_uid IN ('demo-admin', 'demo-member');

DELETE FROM users
WHERE uid IN ('demo-admin', 'demo-member')
   OR lower(email) IN ('admin@myshell.demo', 'member@myshell.demo');
