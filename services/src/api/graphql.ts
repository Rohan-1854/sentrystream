import { Inject } from '@nestjs/common';
import { Args, Field, Float, GraphQLISODateTime, InputType, Int, ObjectType, Query, Resolver } from '@nestjs/graphql';
import { parse } from './controllers.js';
import { type Incident, IncidentsService, Search } from './incidents.js';

@ObjectType('Incident')
class IncidentType {
  @Field(() => Int) id!: number;
  @Field(() => String) stream!: string;
  @Field(() => String) zone!: string;
  @Field(() => Int) trackId!: number;
  @Field(() => String) class!: string;
  @Field(() => Int) score!: number;
  @Field(() => String) level!: string;
  @Field(() => [String]) signals!: string[];
  @Field(() => Float) firstVideoS!: number;
  @Field(() => Float) lastVideoS!: number;
  @Field(() => Float) lat!: number;
  @Field(() => Float) lon!: number;
  @Field(() => GraphQLISODateTime) createdAt!: Date;
  @Field(() => GraphQLISODateTime, { nullable: true }) acknowledgedAt!: Date | null;
  @Field(() => String, { nullable: true }) acknowledgedBy!: string | null;
}

@InputType()
class IncidentSearch {
  @Field(() => String, { nullable: true }) stream?: string;
  @Field(() => String, { nullable: true }) level?: string;
  @Field(() => Boolean, { nullable: true }) open?: boolean;
  @Field(() => String, { nullable: true }) text?: string;
  @Field(() => Int, { nullable: true }) before?: number;
  @Field(() => Int, { nullable: true }) limit?: number;
}

@Resolver(() => IncidentType)
export class IncidentsResolver {
  constructor(@Inject(IncidentsService) private readonly service: IncidentsService) {}

  @Query(() => [IncidentType])
  incidents(@Args('search', { type: () => IncidentSearch, nullable: true }) search?: IncidentSearch): Promise<Incident[]> {
    const given = Object.fromEntries(Object.entries(search ?? {}).filter(([, value]) => value !== null));
    return this.service.search(parse(Search, given) as Search);
  }
}
