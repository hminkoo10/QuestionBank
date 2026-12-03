-- One kind of account: what someone may do depends on their role in each class
-- (the creator owns it, people who join are students, the owner can make teachers).
ALTER TABLE users DROP CONSTRAINT users_role_check;
UPDATE users SET role = 'user' WHERE role IN ('teacher', 'student');
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('admin', 'user'));
ALTER TABLE users ALTER COLUMN role SET DEFAULT 'user';

-- An invite link may stay open (no expiry) and admit any number of people.
ALTER TABLE class_invites ALTER COLUMN expires_at DROP NOT NULL;
ALTER TABLE class_invites ALTER COLUMN max_uses DROP NOT NULL;
