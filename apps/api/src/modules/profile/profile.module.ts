import { Module } from '@nestjs/common';
import { ProfileController, PublicProfileController } from './profile.controller.js';
import { ProfileService } from './profile.service.js';

@Module({
  controllers: [ProfileController, PublicProfileController],
  providers: [ProfileService],
  exports: [ProfileService],
})
export class ProfileModule {}
