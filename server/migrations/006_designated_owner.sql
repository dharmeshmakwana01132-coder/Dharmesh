-- Ensure only the designated owner email (sam266800@gmail.com) can hold admin privileges
UPDATE users
SET role = 'customer', updated_at = datetime('now')
WHERE role = 'admin' AND lower(email) <> 'sam266800@gmail.com';
