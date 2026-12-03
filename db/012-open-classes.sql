-- Classes now have three levels of visibility:
--   open    anyone can find the class and join at once
--   public  anyone can find the class; a teacher approves each join request
--   private only invitations lead to the class
ALTER TABLE classes DROP CONSTRAINT classes_visibility_check;
ALTER TABLE classes ADD CONSTRAINT classes_visibility_check CHECK (visibility IN ('open', 'public', 'private'));
